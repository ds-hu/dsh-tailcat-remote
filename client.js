// --- WebView compatibility shim -------------------------------------------
//
// The Harness WebUI runs on engines that already ship the ES2023/ES2024 APIs its
// client calls. HarmonyOS and older Android WebViews do not, and DSH has no
// fallback: the connection never leaves "Reconnecting" (AbortSignal.any), the
// settings Models page stays blank (Promise.withResolvers), any message holding
// a markdown link or image throws in the shell's renderer (URL.canParse), and
// PDF preview fails in the pdf.js chunk (Promise.try, URL.parse). This plugin is
// what makes a phone reach the WebUI, and its bundle is registered before any
// plugin applies, so the missing APIs are restored here.
//
// The list is not a version table: each entry has a call site in the shipped
// client bundles. When DSH starts calling another API, add it here and bump
// REVISION (below), which is what makes an already-loaded page re-run the shim.
//
// Rules: ES5 syntax only (this must parse on the engines it repairs),
// feature-detect instead of sniffing the version, never replace a native
// implementation, never throw into the page.
(function () {
  'use strict';

  var scope = typeof globalThis !== 'undefined' ? globalThis : null;
  if (!scope) return;

  // Bumped whenever the installed API set changes. A page that already ran an
  // older copy — the harness swaps a bundle in place on a rebuild, re-executing
  // this file without a document reload — must run this one, or the APIs added
  // since never arrive until a hard reload.
  var REVISION = 3;
  var previous = scope.__cuplivoHarnessCompat;
  if (previous && previous.revision >= REVISION) return;

  var REQUIRED = [
    'AbortSignal.any',
    'Promise.withResolvers',
    'Promise.try',
    'Array.prototype.toSorted',
    'Array.prototype.toReversed',
    'URL.canParse',
    'URL.parse',
  ];

  var report = {
    revision: REVISION,
    installed: [],
    present: [],
    failed: [],
    missing: [],
    userAgent: '',
  };

  try {
    report.userAgent = String((scope.navigator && scope.navigator.userAgent) || '');
  } catch (error) {
    report.userAgent = '';
  }

  function describe(error) {
    return error && error.message ? String(error.message) : String(error);
  }

  function resolve(path) {
    var current = scope;
    var parts = path.split('.');
    for (var i = 0; i < parts.length; i += 1) {
      if (current === null || current === undefined) return null;
      current = current[parts[i]];
    }
    return current === null || current === undefined ? null : current;
  }

  function install(path, factory) {
    var split = path.lastIndexOf('.');
    var owner = split === -1 ? scope : resolve(path.slice(0, split));
    var name = split === -1 ? path : path.slice(split + 1);
    if (owner === null) {
      report.failed.push(path + ': owner missing');
      return;
    }
    if (typeof owner[name] === 'function') {
      report.present.push(path);
      return;
    }
    try {
      Object.defineProperty(owner, name, {
        configurable: true,
        enumerable: false,
        writable: true,
        value: factory(),
      });
      if (typeof owner[name] === 'function') report.installed.push(path);
      else report.failed.push(path + ': not defined');
    } catch (error) {
      report.failed.push(path + ': ' + describe(error));
    }
  }

  function anySignal(signals) {
    var controller = new scope.AbortController();
    var sources = [];
    var index;
    try {
      for (index = 0; index < signals.length; index += 1) sources.push(signals[index]);
    } catch (error) {
      sources = [];
    }

    var listeners = [];
    var settled = false;

    function detach() {
      for (var i = 0; i < listeners.length; i += 1) {
        try {
          listeners[i].signal.removeEventListener('abort', listeners[i].handler);
        } catch (error) {
          /* A detached source is not an error; keep tearing the rest down. */
        }
      }
      listeners = [];
    }

    function forward(event) {
      if (settled) return;
      settled = true;
      var source = event && event.target ? event.target : null;
      detach();
      controller.abort(source ? source.reason : undefined);
    }

    for (index = 0; index < sources.length; index += 1) {
      var early = sources[index];
      if (!early || typeof early.addEventListener !== 'function') continue;
      if (early.aborted) {
        settled = true;
        controller.abort(early.reason);
        return controller.signal;
      }
    }

    for (index = 0; index < sources.length; index += 1) {
      var source = sources[index];
      if (!source || typeof source.addEventListener !== 'function') continue;
      listeners.push({ signal: source, handler: forward });
      source.addEventListener('abort', forward);
    }

    return controller.signal;
  }

  install('AbortSignal.any', function () {
    if (typeof scope.AbortController !== 'function') throw new Error('AbortController is missing');
    return anySignal;
  });
  install('Promise.withResolvers', function () {
    return function withResolvers() {
      var resolve;
      var reject;
      var promise = new scope.Promise(function (res, rej) {
        resolve = res;
        reject = rej;
      });
      return { promise: promise, resolve: resolve, reject: reject };
    };
  });
  install('Promise.try', function () {
    return function promiseTry(fn) {
      var args = scope.Array.prototype.slice.call(arguments, 1);
      return new scope.Promise(function (resolve) {
        resolve(fn.apply(undefined, args));
      });
    };
  });
  install('Array.prototype.toSorted', function () {
    return function toSorted(compareFn) {
      var copy = scope.Array.prototype.slice.call(this);
      copy.sort(compareFn);
      return copy;
    };
  });
  install('Array.prototype.toReversed', function () {
    return function toReversed() {
      if (this === null || this === undefined) {
        throw new scope.TypeError('Array.prototype.toReversed called on null or undefined');
      }
      var source = scope.Object(this);
      var length = source.length >>> 0;
      var copy = new scope.Array(length);
      for (var index = 0; index < length; index += 1) {
        copy[index] = source[length - 1 - index];
      }
      return copy;
    };
  });
  install('URL.canParse', function () {
    if (typeof scope.URL !== 'function') throw new Error('URL is missing');
    return function canParse(url, base) {
      try {
        return !!new scope.URL(url, base);
      } catch (error) {
        return false;
      }
    };
  });
  install('URL.parse', function () {
    if (typeof scope.URL !== 'function') throw new Error('URL is missing');
    return function parse(url, base) {
      try {
        return new scope.URL(url, base);
      } catch (error) {
        return null;
      }
    };
  });

  for (var i = 0; i < REQUIRED.length; i += 1) {
    if (typeof resolve(REQUIRED[i]) !== 'function') report.missing.push(REQUIRED[i]);
  }

  try {
    Object.defineProperty(scope, '__cuplivoHarnessCompat', {
      configurable: true,
      enumerable: false,
      writable: false,
      value: report,
    });
  } catch (error) {
    try {
      scope.__cuplivoHarnessCompat = report;
    } catch (ignored) {
      /* A frozen window is not worth failing the whole bundle over. */
    }
  }
})();
// --------------------------------------------------------------------------

window.__ModuleLoader__.load({
  id: '@ds-hu/dsh-tailcat-remote',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useMemo, useRef, useState } = React;

    const NS = 'tailcat-remote';
    /** The long mask keeps a hidden address from looking like a rendering glitch. */
    const ADDRESS_MASK = '******************';
    const API = '/api/tailcat-remote';

    /* Artwork: local assets only, no runtime fetch. */
    const BRAND_ICON =
      'data:image/png;base64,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';
    const KEEPER_PORTRAIT =
      'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAQDAwMDAgQDAwMEBAQFBgoGBgUFBgwICQcKDgwPDg4M' +
          'DQ0PERYTDxAVEQ0NExoTFRcYGRkZDxIbHRsYHRYYGRj/2wBDAQQEBAYFBgsGBgsYEA0QGBgYGBgY' +
          'GBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBj/wgARCAEAAQADASIA' +
          'AhEBAxEB/8QAHAAAAQUBAQEAAAAAAAAAAAAABAIDBQYHAQAI/8QAGgEAAwEBAQEAAAAAAAAAAAAA' +
          'AAECAwQFBv/aAAwDAQACEAMQAAABy5PU1XOOJBrnHkdca62Q11wPd6tPz7Lw+MzMUMloIkHTox1M' +
          'uyVYeL06Ehr5GmfO2mm1Gv06Kt03Qqndqd1cieOJMx3GH5tTJQwJc86NvriwSrqxofQtNJjgio6P' +
          'SkTLZDLkjrDo3XGHVXXAdSl1g7bq9GmN6ZYqlLr9H+g/n7XMFshnbnDV7kslpDo1df8ADYdS+hPV' +
          'EjbeIDVGQ7zoD8sEYqEbLQ4AI4y0Rx1ISH0R8vapF7JTc2jZC9Uyu2TrdMs2mOa+cw9SzDo5o/yV' +
          'JeWjoySgHBvECNpmmRzwyxe8BKlPJ6hVJfRsOnBuTw15wEdNg3m2oc9yGMewwS1kw8O2ScrEzo/f' +
          'sRnEWfGLFAa4xHveqV8WlC1odBTvLLOtcUohppxT6ps9v00bdKtfo1jK1q7M1TKzPnCzRu1VzTIN' +
          'khF5zYYdvi7xnulZATcq/p1FV1MK8U3TGur524eQvyfn0Ej5faVes968BpefJtLIW020aQqtLc1X' +
          'M9L1Gey6akqX6x7c1HXcp4KIufCZAzbMvNqhVjkXSDrkrU6pjltBVUnjo23OWtt1Ph8dIKp1wKQz' +
          '3udY06Jz1ordmi6QMgAYK1qck4saj6YprKbBY/Jwc35ca5Oy/wA35om0R7KbDJStOaD4+K3KysKy' +
          'iGAf5eTpAZY2jhnVVgvNM0LDqLLzaFT0GSyiVC1yE9IpgH981xKkJtDvtxu3HSQAU2Nt+f684ER2' +
          'X05lvVGQqJLsTIKpCMvtMoqjwZzyaOjyxnDvIV2KfoUjj0RpVkuN50yyyliy6OSDDqaiBT3AaHPK' +
          'mUkcGOvkSKq1/asHrOGXJjaZiPJjnI05BFOdjqFoax6cIPCJ34vO8ZHLPRxxYT7rkvR7nk+h8/fL' +
          'EMOxq8+yRWSu9VeXu+SJKmnw44gloHIr1AzVJjjYvfBofj7zacMFCa1jKZ7LfKDnWt+VPOujHW+l' +
          'CyQ/JzVgpshG2q2TDtUz3tLvmEE86LeanBjpryueaVBvQEamxszWwz6OttT6OQZEkM4mXoPTc9qF' +
          'Ix6amtL3VV55CTfpcMMXr1cRQ3FdaQVIxiZhYuptyLzfz/NTSOadPVQNxyR1RscXmU3nZUkBOToH' +
          'HHDb81ArxM5WS4aZtE3mpM5eHNJH+hmZMazzSKZoFKvEdj6mf6ZV6rr5u+ZUFoTzbHHiBzVqyWNa' +
          'jCw5RGiH1DR+f16zGWSm3hLS0HZL45QmOKojYu04uSfcwpSLpJLt9JLsYaAkmwZZPNck3HAtc9k8' +
          'LMcn0AlPnM+14I1bnt/KV7vW+KS4jnFJDj7SU7/AQNwz6rYHORl4nnRUhNxGWW6l1nsdAlIOXcL6' +
          'LwZXm3FTyGuKoLIL9XNeeUDiYvL0X41CtfMd9xVCVp6CvJ6Cuc6HPd6huahkp7dzP9dy6IuKnaWM' +
          'KhXWr3l3S6hpwSCUEKnmnUqkr84LFpZarjI3++rB5XeNuOJ31PAlMvC75PW++5wHN9wEiRhgYtr2' +
          '04nf50tocSZOtMhmzqxvdjouiLQwpl9V3vOoUrvGf//EAC0QAAEDAwMEAQQDAAMBAAAAAAIBAwQA' +
          'BRESEyEGEBQxIiAjMkEVJDMWNENC/9oACAEBAAEFAqWsdnF+Ijil+SiS0pqvbTwlIlfrGEHXFcXC' +
          'pms0DgqO4bRQrmgU5Aantz4cgIwuEbZOkYsyAcqU1typTStt4+XdKWk/JPk4tJSdsUlYpPSUgJsn' +
          'xSFtL2/IRTfESxUWfLi1H6gjPDcLHrXUmjyyOzuD/I2M/vRMfPsvpE+Rez4bFMDjtisdv3+l+JNi' +
          'oEZINFzS0PwWkWl5p0tYAqYTSrsW7SoSyX7fdxOLJjMW0mo0O8RQZp5NzuPKjSpmj9p2T3isc9kp' +
          'Wsg07gVXuY0CqvdstLitL5Nr6ZJEZhwYcV/dephxlIxQZ7Ry248qyHgHSFRKk4BKzxj7+n5Un59w' +
          'DVQJpfdNKcEleTlFrFKlEijQrqHtb3wavDDyFRustNXa7Ay15Mhu/wALD4H80u1heiE4lLS9v2HL' +
          'iflo5L41oXA80LdDgaNePdNnoOXB2VUKxWKJKD4nS0aZqzXZp6FIegxJceS69GvSDHcekrAuGgZD' +
          'BP7RdQWQI7Je191+w9oXIlw5zHA/t/8AshJSnwXsaT8rGIS7RcbecJ/aRXHWiA9NOBTa6hxSpRgm' +
          'jSpVeG/Bg9UR8WZE/kOmrH1AMWHJaF5b7cUiWhwdLnZKSkpPeeGeWv177YrHy0LrsT+1OcjtyWrn' +
          'ESDI8mM9BNDVFEsBkH1pUpUwvTFv8i/S3DnXzqqOidO9LGjltmR0hXmxTJcc7oavvOcjX6T6Eptr' +
          'SzSJSVitNMqguOqUCagXi6APT8MUkQHIbkYWboxLguxXHmOF/D9KlW+4S4KsMPpeeqkVemOknVG6' +
          '9WRC8mO0Tsh1Nie4CgPZKL2lfoPURjfta1prTSJzj4j8mTjI23aHtdvp0AcbcgpHmFdgaCe3CFpw' +
          'TAfSZSh926ank9RqJ9M2J7Z6h6hYV7p21KkhvqKKIvl9yH2SipPQJQ/l0+OXZkPYmIJaUHgPaDwy' +
          'OKZZ3unbS5iQi4R18jbmXltRky3pCihGQE6jjQPHRhpoeXAaOvKksx3ZjG/O6okSXYhGIubV4sOv' +
          'TIr9pRfinoUpG/l0/wD9+/xxSNuCoJ60cp7RtEbtPNqaZ2785k6vNwN+V4q074BzEjGE28W1dwgR' +
          'KcHhGU8fZB1qejkJycJC43UJxBl2uesZm9xNi5ftf9P17BOWxqCzvOQ5hQpjFuOTTrPhzpMUozwU' +
          'o8o3m02pdEFtnXd5IAgfwZFb4cHyG2LO3HJwWd5U3qLh00pSWraH9eY4Mme6Rv04ACjOBuTCJ4Yv' +
          'JMsI0v8Ar+kr1TdNPOMyGmPEkhjTcIaSG4ahLjyYjkd0+KAjKLoeZYjtqA4Ts8x/ZUNVCAjRFpAv' +
          'zxlGWEQZskoYBsJcmSh6jT+otKuhyM6rMqkofwSi4IV01GDS8UfyrPbH963eQJ1KiPm6xK8lh+ED' +
          '1watwq81Eab+hVpe04l8GexpU/i3/JSCjOk4b3lmEnzLggnp8ZvSgyQXyE9uFpbVPtNL9oaUcgwq' +
          'GsMv7EXEYps5IUuRepjiRv5OWUCXcGHYzIg39K1il4QGDclXJEOddHdAAmGW2UUTDFSEURBecLuX' +
          'KMK2ptonHX1pf8W1wA+0oftSYK5mz5UgYLYOyXm4zgEASibiWxSiRP8AqdkaNQ7YrFaEyelttvfn' +
          'S7+ygTlbXaXK1OY24dyj7ccPxj/fC2Ck6xyWRgi7y6H+X6bXUIrT4/EXyaqabbjdhZE5k6ypIdZR' +
          'ltUXIjhE7DI+x9BKqU+3JmLGjjHhyiJydIRErCIkpzfcKQTyhwoGrT1pli9V+ga0pssUvwIOFHmk' +
          '5ovgjBfegwYbwMq8NKKk5mkpO2OexEI9xTJXV1UantaLpJzgzyJryoYcMMUiZC2K/vQZbVyg0ifa' +
          '05Zyo0hUJIY+1bBQcjETKwbiEkPfZEpPoUkSkDUfZtRaE3Tfk35QqQeoj/ORlDHkNCqAfjbnfGul' +
          'yVyLesaSRPgn+fBiOQUuFB/jebpqSgutORiS2zvLQUXKJ3VMijaomnv7WdJ3HBTgGP5C8yW1bc/9' +
          'D+TiLoMSRIVygeHLwiBuLJhkAZ5IkVUc04LHHFaMKSCtNVhUpknQdtElmYFK6KGqKNE82NNymHHO' +
          '8yVsi0NIlWx4jG9A0zIzmpCIT5AhI24TCwkj3OxTmnIxwzVt8vYIRE3a7i9UizXCFD0oioCKiASE' +
          'qJQrhNwlXnQ0pNlbSnPMYjsvTiM7oEGWtRNy23iK4MiNUqYMYeSJsakqoW+0M7NvvLmu86cJGjrL' +
          'tpRX2X20E6RHIxm+NzYK2zGUbjWK2wf+SWZhH+sAzClJ1FZIvR8NK6ls7FspsDUXVREbhb0LCgYf' +
          'NbXb4KHPk2xLZyqRI0l1PlovTJFHjxSfsDTklkxHkEWmgHbuS6bU64kScqq87JhKyzaxFxyUzPZR' +
          'I3nS7Z04e8LDLSL9+uowRbPFjPynf4N9RMpNoaWfLcqy3S3FYwlW66x4FvQSBqaVSLFKkx4PTkmM' +
          '9HBGqX7Rx2HnhYg7bTbdT20ctfTB7wnFJ0GWHBMcIHpLmCrbL843/Hwmt2W/p34EOQaPDPORbLa3' +
          'bWwcLU7JCl3sdUjrtNoLFyxy/EZebuEFkYbkeQ03Y7gEG8u9VQAouqXVp7qW6FTl5ujqLKlnStrr' +
          'jS3YlQry+b7WzTuN6wL4nU0t16H1U2eUFa1UunYkPrIlWeMhlc3PDtzLjke12iEkBmkeFaJvQ+Lo' +
          'IFzb3+lIp7cvs0BaLlMbpQLQP14pt1WzZuvmSJrixr71Fbxfuba8s4KkIAqfKRaa5dtQbVpu9y82' +
          'ZZbcuccm5pRtECkLJIWTZBHYQIqU25uQoZ/dut2chTJEgpcisdsVj6PfZDMajWfzYN01CDbfLgKt' +
          'KbbUS4kY2WrvMBuLa4xuT2wFpk9agIIhLX/ynqA7qS4tePfLUW5bZF2chSZk1yeaVj6c/VbZqw5e' +
          'hmYOlRUAydy5O/OArpZSgTJ2WMooicgO2KJhPZLSJxZXtVt6kZ0X2BcGYjM6UMp5F+j9/Vjvarkb' +
          'KyNT8NsMVc5f991gQjICYtjG47bmjC3NnuqPycWgSv3XT8kUY6jbdmJ8tac1j6OM/SlRrRaNp9nx' +
          'bpSLzZ5O9YJNwSNGhQtmPcl0SNeVJGodv3iktiOhsU0j2T3V3tJu1ZtwLWa6nA99hwtNWCzbTgbE' +
          'j6UxR3GcrArl1e3TLn3zBCuN0uXhMKSuHGNlmRaWn5dwjCgNhyvdKWv/xAAlEQACAgEEAgICAwAA' +
          'AAAAAAAAAQIRIQMQEjEgIgRBE1EwQmH/2gAIAQMBAT8B8+tkxSotSGnEl7Ikv4X4Ii7ImoPz7JQo' +
          'reLEhP6H7El5pHayV9DW6wj+xEn34QjZRQisjyNX2ShRRGnhnTIVZNU2t0aeGNZKK2b45HKUiOm2' +
          'NEIWTxgiauVe6F0Nfor7QhjyacDil0SRH19mSk7e1/WyEaawc1HsWomdbIiNk39lt7I1I+1bLaMv' +
          'U4kIIolf0Wci2SdjQ6IsllWLZESLTRRIvdscOEUiT2oi6R1vbIarRHVsbLRy204/bNTOCfZQvZUL' +
          '9FGCtqoQ5nxvi/kVyNWH4ZOJCKlklLiOVsqyrR0KV5NKKlqJSJfChx9DU0J6ToTORyNPjy9+iGum' +
          'vU+asxmQnXR2MWFsjroupJkpVHkjX+Xil34p0PVepDgJUV9khu8eEuifyV+BJPI3eX5J0XeRkuxL' +
          'wlCsb14XtBn+li8P/8QAIxEAAgIDAAEFAAMAAAAAAAAAAAECERAgITEDEiIwQTJRYf/aAAgBAgEB' +
          'PwH6WVZTQnZH4sv7GMYyD+lSvSSw0LhF/R4fCy9PwZDxpJ1l4sT/AKFLDPwfgi+XpPwJ4vCVijQ2' +
          'JjYujPT460YmWPCJSLEPvBRWK/dJeSmz2vRiInFn038b0kuiZKReaxETEhifa0Y+YWqdsWZK3q4W' +
          'ShQkUysSZEjh8dj2Yokp14P5dJcFGxKiy6LPBLiF6j/RSTxWH/hKJ6Y42Vs8QhrRXtdi8F7+z5CW' +
          'zVi5zC1jK83tJFFYef/EAEAQAAEDAQUFBAcGBQQDAQAAAAEAAgMRBBIhMUEQEyJRYTJCcYEUICNS' +
          'kaGxBTBiwdHwJDNy4fFDY4KiNFNzwv/aAAgBAQAGPwLp6gZ5lVQ+4AkFWc+Sq3ijOYV5hqDsxXo8' +
          '5o3uP9w/ojG9oN3ulXb7wPdfxfNVbg/mmCdnE3C/9P0VdRgmvrxNUTZOxaI/mnwzHoJPeHX9U9js' +
          'x6tfIbS/7qmiposOwfkq7KahCEmkrf5Z/wDyqPFCg6KSrOSEdpG7J55L037M4vehGv8ASq+RUEVa' +
          'OYLzSvS/9RovH6FPiJ4m9g/l6lFTlsJ2nw9avdd9VepVcOR23e6cvU32vf8A1VcFjUNXBFEW+7RS' +
          'Pj/hbZSpY7KRQttMLo3Y9rxUf2fOfayNqW+OnwVpkipdu4t5Js2rm8Xjz+W2u1o8/uKckY3ahFjs' +
          'x6t05jbpRbqKpLuyNSg/7UeW/wCyzPzKrZ7JEyg5Yq5uY5a6OYKBejODHtDyDgt5ZPRZiPebR/zU' +
          'zZo907dY8OI8kxmgbdd8Si06eqeg2j1R+JvzQocVfaPH1QQq7bLLKMA/PlohFJnoVWd7GN/EaJsF' +
          'hA3sp7VNBmVA1srgyYUpXxV0njbgjDO283LqEbTF7az+9q3xQOym1xXksE09dlFnsb0VUHjTFC0Q' +
          'CsDhXw2U1G24cjl6jWWi0MZPHh7Q0vcijbbZb3fadrzY3ut/RW/7UtJ4izds6V0C+z7SBS7T5UKh' +
          'tYPsnndSdNWlCVuayqMiOYQt1jH8M44j3K/l6pR2grxxGzDbRGCTOM4eBWA9mcuiBLrvVFrhdeMw' +
          'sdpGy8MxmgA2pyorL9ltPEBvJfH91UDvdeB/1Tadp8II/qH+ExloPsw64Xe7XI+CEsJrXNqFirV0' +
          '2beTNURy2lHbRU5bK+o1w81crg8XUWSNqCrm8aW6Y4psMrZDOzCN7RmORVN04HqqOZ81dIpeVdld' +
          'FV/8qz8Z6+7++idJJg50tKcsaJ3SRq3eZik+uKtNidhE40/4nEJ1hdI26AaNf3SE21O7bhSQe64J' +
          'rvL7gyfju/L1mPOQNU5jOItNG015fkr75/RYHYhseq4/aO5uXCHXNDyVx9BO359VSVvD7ywPgr21' +
          '/ohbSUYhwqrK20NxdK3E64qY/ib9VLBo9tfgoLbG0kOZcd5KCa9SoNfEfsKWF9bpNHJ0ZzDvy+4t' +
          'TBmHBw+CB2YbeFQzMHbbUnqt0c4zTy2FrhVMdvt0CcH6t/VGP7Qi3jdJWNwd5aI2iN7oBo3BwPzX' +
          'tBdrxDRVCrouFygitDQfaNo7lirSP6T81ZnHCr7nxwTpGduFwkCfHgJWESMb4KO3Rjhkz8UB32Y+' +
          'LfUG2imjOtFJERhmEL2artcOqbzZX6p8VcxUK/IbrUZGvEMA77tU0WNnE01Msq9raHvVxjS48gFj' +
          'W9TVe0eaclhgsSW9EHRyNcvRZTeglwMedFFarPBd468WeFE+GzMYyyuq03hi8fknWmHCSAh3iEbu' +
          'BcMPwuCvFuWF3psGweO0v5UThzYm2moBbhjqrt01rUH1GvHeJC/5FNjx7wCuzGsbMTTVOiBcImmg' +
          'Yea3kp8gh6BBcYGirSa46qGe7TjFVFcpe4isOWx0veBA+qbNShIrwqJ+btL6i9i2JlzBrdDr57HR' +
          'A1vinyRcf5d4B4/P98lvWfy5hvAR89g2EbZotTHh41QdDHvJCC0NXpH2m8zSnuaNV1zasGnNqp2m' +
          'HEHmNlUXDuvJTWnvVcEyUf7jvnROoKupkPzUsj23p3cf9lvJGAB2gV4DqeqijcA7iqeiLy2lRShT' +
          'WdNgiGpqiX/6ZNE8ejOk3Y944BY2Ctaz8NRhqfBROirde29Q40xoUxwyvBWtnQU8ijDJ27Id43qz' +
          'UKqPQbS3rsG4/mOFPBRSuNTW9eQorze2Ml6BPg9nYVHYcnc1jghEHZ4XfFNY2AOcBRtwq86taBvg' +
          'stm8h4RqDkuN5KwCLuQUchGhVUJiMd61oVosrcHvOfIK17+aeIGN1NyK1PI9FZr0/wBoY2RwddGT' +
          'uQ/DmrMf6h/2QcNE8e8ShJmNRzGux7kNgPlsa45nNcPbYSQmknibwuRETDL1GS9IjZclHI9r+6u2' +
          'yKml6mB/RCCy+0a1t52OXmrxjcxvKtcVXEn13Mb25OBqgjb2WtOwMAYGsfVpAxRdI8ucdXJ1psdo' +
          'Y0vZdNSARUUIxUA9KjbuojCzib2Co4Q9ry2pJblig92PFSn1RwwjjDdvkvDY4fBV5YJtcVPE93CO' +
          'Np6JxFCJMdwD9UCZN00dlseCfuBO8tF8kuOAQvP4Dm4uWDS0uxdzPn9xXDxK30pNBgxvJCNvcYrr' +
          'dU0KeZ126yM58zkhXUKB1Wn2dcDsA0KjtTBiQ0k+VEAPEnkgF5LzVNjm6EKKvPFMtDXMbcF0HUoR' +
          'jjlkOZR3rOIGmKe6zXmlwulrTSoQE0eNMU1ta3eHbeDcPWMjq3RiU+401e6p6I2djq7pgb55lNKu' +
          '9FA7XFWOhafYCtPE7N13+4fyXo8nJbouvPd2ugCKpzCczkvDYH+79E2RpxaVEd5ece6O6nv7wFAE' +
          '20wGkw7QOTldlYYyNHKgF1v1VBt3YGPq9lbp3s4NQM3I0bumAVLlM4tul8mXJBXlQHDstWLnG7wi' +
          'qIV4YjkqxkVOBP69V6RFhe4XuVV0GKJ5lYbKOyRjOOoTS9lY9QChPY53NI5ZhUc8O6kK/Kb1Mhy+' +
          '4bedS8aDqdtKVTbMML2LvBEuFLxvph6qiaFfGTsVVBP9GdSUMvBpyfTRXXZ5SMOY2OQCB5K81ZoC' +
          'Rvg5AaZFVik3crcjz6dVdfRkvLn4fciR2Yy6bXTyGjWBOmfmdOXRWL37mPhVAaBNCYi0/wCFu6cV' +
          'Nlnn5OAKZLZHFri2gp0/fy2miqqaFVH+ViuMV5FccN9vJX2yGKmIxoWlGO+10jM9Kjmqn1CLxb1C' +
          'oZXv8fV9GjPs2HE+87ZaYj2YrLcHiU0HOmK8kAdRsbMO1E8Go93+yqzGGXiYVXkE99faQu3o8CcV' +
          'fd8EUSQr7dnRXmlYK7eWaEkbyxzcnBcUjjOO01x+Y2XNfosXNC4rRC3xcixk8TyM7jq09TdRn2rh' +
          'n7oWGy1yx5zTUJ5BRxMbR10lx54o/BCTKovbMr7D2m802yOmvFuDXajkvRpBR4zQdmOyRzGyjQT4' +
          'L2Vhnd/woF6TaYLkdaHiBou0qZFYrLFYhYRtWK3jHFrm5OGi/iZWGoqKNxT5JLWzmakBWhrZXT1k' +
          '4XA1qv8AxH+YVnltLN22uPhqmSxm80jA7KdqU9lv5noi5xvOOJJ12Sy3qUaaJ8Du02Q1Up9wBqHR' +
          'Pu5sOXMJ0RifhjlkEWn4q/ET5JjLV/Ob2JmivkQrzrNLd0ddwKZPPBA2nDfe285xXsGvP/ziuqkN' +
          'icesj1a7NKGwu7PDjTkUPSLTPI7W7RoUEtjvNifVrgXVxV7RYK+xkzn6UjwV17aIMGeSMc0LJXEZ' +
          'vxVoszLZZ4nmMsF1+SrRCWJo4TzWFFHLTsOp8V6ZDaJBLDwXG/vqmtltcpvfjOCvHEnUqtDRZVKk' +
          'HOjfmpnu7D2bweLcD+SdI/NxvFXiOIULvNObRNeaTBvYkb2mr0jewwnK6Bi49AFvPtKhb3Ym6+KB' +
          'ZZ423cqNCLTWiYTg4SVbXVFkd3AVN4q860RinIEq9Y7U8bzhfQI721Su8XlMj+0ZYawvo0SC8eho' +
          'rRY7I8GsdCLt3NF1obflBoG50VGQSU8KI+zYx2dXOW8lmhOGAFcE6GQYuwr0ToXYFpuqscTneAQ3' +
          'TbgOJAV15xCmbrdqPJWux++y8Porg7Rw5UTWTEVpiRqrqon07tHfAqJuBL33h0CjFMK1PgFvHtrG' +
          '4XXp1ossu7obtDqm2Vz2yyv7rTWivuo61HN3uqtVccc/dQx4eQUFoHdf9Qmj3gQqVVyRt4Z4prrN' +
          'AA4O7g0W9dC9rRqQmTTG7FQtcUdxBK/4NXs7NGzq4kqjJIm/0MWNtlx900Rv2mY4U7ZV7X6p27DT' +
          'e5psM124cBQLuVKe3SqZGci4xKex3zunOvMB64oE5qq6p28wbTElXWucY28LL2jVK7lw/mnu3ZDn' +
          'cDfEqKNvDJLiKGrjXLwRkcAZ35u5bPZm8gPNXSMVaBmWNvfAqJ9cnBBUzKxaVNY3RvvZVVMFj9xe' +
          'XFDco3MLfN5tkVntopcdHj1p/lUB+K7QXNOid/KiZvZevut8yh1TZDgXVkLiuGu7bwsHNelz13g4' +
          'aHuqlFdaeNYZBEnZNZz3gR8QrpzbgmP5tBRHMLcthaatvXiUbQ8NBPL7v2bi0pkzpnOm5XtOSskE' +
          'RvRBnCTmgCM9U1jm0FUZX0uxivkr0gpLan7x/wCQ+myKxQdq4N5Q/JMlpWhw8U2NuQQYM3YeSw0V' +
          'NrH++2qtUQyvkjzxQB7pLUGsYCQK1KbNKG3hhwjT70O7uqitDJCcDdAyKuOaRhqhU1oNVZrJpK/i' +
          '/pGKZGDUhtaDTHZffmU+R1eVOv7oiS1VzO2myzHlwoSf+yMH8lI2QnE1AGqbI2O7TDH79tnc6jb2' +
          'HRQ2oEUyK8U5kLS6WNoII7vNWkXr7jGHXzqr58lJapBWOAX6czom3+2Rfd4lOcOzk39V0Gyu19mf' +
          'g5pvBWV9mhc9wq3hWOFNmf3ccjLBEQ5oPFxK02b3JC357ZIy4FzTVPdHxS5NHVXpOOWTikcdV6O7' +
          'KLhqNRpssv2b/qzvDpKclSMUZ9UGt8AqD1RarLhMM7uF7+6fJK1xdeJF7MpzqUqa+pigWWQOvDN7' +
          'iU6J3aY4tPr7j0ye43hDb+FFeJqTmTtmgPfZ+/qmWdnZgYXnxW7jPtnZfh6rErfyC9u8Ws94qX7Q' +
          'tJqRgEAMmq98PW//xAAnEAEAAgEDAwQDAQEBAAAAAAABABEhMUFRYXGBEJGhscHR8OHxIP/aAAgB' +
          'AQABPyEp00TNo1cEoNGh6YDv/hLNoqXmGro3AKX0bH+qcHUh3cowSAtE0OsJfE3ROSMlBWJ6KKfK' +
          'Y2hvUs36vc86zKos5w7P5JUXrFAPEK+37E9/p+ItijCYsMnomXUJaFj5eJfdbV/IwKqic6IMnk+o' +
          'TFyddnr+Qm8LT8nWEK9L32Ju3wFYgvLSZ5peJl4gq3o+gJo9Dcxrt+pvbMyxKJU0gqjL2YzNnWOX' +
          'JLEpXj00rVoPSJoDF0erpxw95qDJhAt7Z/k0k+U5+ZYAWLbg89XSVV4Lr0plYYstcLf1MqoEh/O1' +
          'wgGBkcZa8LcSxRETUY+iqrWYuw/MFWi5pwTAwq295UCCAzKiowFwdoBYnHTkhmW/jZmCDWOlvUbP' +
          'E6ehTLcmqMaOvj8Xw7wdQhjztzC0zFQubj83K0k0jV156+8y7cAa2tHfWPnMXaZZOzhBA2gDkme3' +
          '5nScfePd8ono+jMzTnVlSG+4gaEqbHT0EKlaMLneqgcsh4YvC+Za1naVbAqnRmUetycxwwg6aWKd' +
          'EdnozNKh1nQ6u0YGPH+n2I7AYquu65jUKsLT4Ic17AFvOu2WXlevD+x7y0U0JRmr90S1XJCtU+MT' +
          'WBVRg+uYzFMy7DGg7X6CGhc39EVdIKqwXs/5KoxIoaiXXat4IYMMJZNwRp+oJDRlRMQULWVy1fJ7' +
          'Q+gjCTYZNkH3gRKKejNXwHzKngo0pvI66RV6Z9/T9kI86wuuwxH1ePjP50jNmqU+MfqCGg9C4HWP' +
          'qDNGHttYOhlTAsSHBa1XkloLACgjjmEWeGKr3RMuVQ56TGAVTY6ePqXkLDo1usZWq2Y8xyusqy4M' +
          'XGFcwf8A3FjcdeGBi+C2v14Q1a3i0Oxn7gJtQn8N5tdt/wAZk7MAAY7SjsPl5OCXI7B7v47QVCg9' +
          'LqCWdKgvXUF3JmDwI4w/YnPhyVjtNFQV7xDvF4va/JHOrZfXtx7Rv46X0O/SKHwUiEQVGyeR/Mqn' +
          'd17xowDfSIWoYQtEmhm+0K+sS3eh/OIl7qPS6fiUDLsQ3908xLQBem9fB4xzCbEWD8nM+x61l5cH' +
          'aMnm1XzDOfQfKYeyLDFFrylH0e0zTpL8uvf0yfiEioLq/CFdp7ht8nzDzErS4iSzso6P7l+A53w8' +
          '1TTS7rGZMjBtAaO8AhFcrtSwzWmqt0To/MEEh27MR7RlxnfKfmXhSYHTB+Yg1j8x8We0cseu1sB1' +
          'DWJhg37yCughZ5j56r+P8qGkdXocX4hpNrgt8xQ7pa70YGaiD+JkQwI4XDAsCOTeWlbqqaqAxBaB' +
          'TvvHGXdMzTUtjrKlwea7XHUjdPCmGFt906TRWjr0iajJE8O00pgxpBBPeP0arIYdGWiHpzdjR+7/' +
          'AEy1glOzmX4fiFWzvJfkflFI4Qcta33H6lTO7NG9R0cQ0jp7QQfGaCBcCHI33qP+oap0vMIsPymE' +
          'VC8FoVOSI0ol7/y4pJkD5H3AghQlZgsa9LXU6IhQMe6a1R021LHoEKwatDI8xzZzcJRseiIrUVxt' +
          'KIkR99Kv9wH5RwZvGGOMhXBftUsGE41M0/DL/HEKt1V3JiAZ2UuMS3/J/Dfh6Q0uVp3Jq8Q584cZ' +
          'YQ1ANKl/DGpxvgYbiPeKwArGfQsG5pMeNYdaWJpefLH+MtTFml07wViW4kcl6HWMDNYV6mDjO8wI' +
          'xuro8E3A7lMR2qwrp4YxZOEq41nvGzKnUb6vaOa6bL/Uqh5iaUy0aldIGwkKlhaxTRituYVWBXo1' +
          'X9Izv1wv91YbjkOWw/uYZoBXXgn3Koi0PX8TTDk4EPzlEZ2ACd1le9PZ/wBjUXalUZT3zQmK3HzU' +
          'IhNGGsEGRBY1LuV+4QDWjlYIC0alXUs0tINe1kFiJAzy/tIMNsd6oEFF7I8s6wS6FhV2xCigTsFw' +
          'orisBVkrhod/O0AAcYL/ALN+Uoyqu2pmAIiXQbB6MD4mdN5eZXhOvdLnld9GjrX8uE9TsUX+X5hk' +
          'k+OsJTrhHn5mQTmlvYCRwHURdL9o5VTCfFC5NOVh/uSAtJ+3d5VagHydZqEoepgZdL9xp9QQ21nS' +
          'g/MsJvO0/pDQTYGtG6d4OaMG3AAc5t1t/ErzaoLdXp7QHWVIZ8yqDmNuWNAVOawfbOGxD5/MIy86' +
          'UBlaNDOsaevzMrR6JX3rHs7Be+TXrD/1YS838pH8MXe+s9L6IKh+ywbhZ+YONth21mdSv1tL9o1j' +
          'XcZzMtpqCKP6V5jUcuzrXHcmd+WLSEgrq8QGdvgyj/IgiR7xTRpmMB1ECh/qvpALi0fB+sI2IXGh' +
          'B6EKqXM4R+IWiU0vNVLK+JnpV+lK/ZDKQq6HL3Zr5o3KCvsQbA/Ecc70Ppz+3mNN078TQDJO1P7Y' +
          'CiiznsDyXLiuzfMzSaO2Z3vlO+4OZc67reINJv8ANJ5IWP3Jyf5UvC2jg90HFzfjvT7QDXbLN3uX' +
          'eaPgKKC6EPQbB75jae4mvoxwelq9D7GFyv8AlzZSS85LfMpc42nMuHjqwlHZa1miApQBB2ay3R2k' +
          'NhOvfpGR5oLCsA71UB7RC6K/aG0CJ5aofOWCvjLF5wQB9syjeFoxy9TPowMCMFs8RGQUTu4CT1sg' +
          '3P8AP3LmFsNjzrEonbLDdzH4Fdao5biKyrVtesAVRj1YwXG0uyAG5RLVhWCqbtcv1Kj6G+l5/UQx' +
          'bCD4/wBiPbtzE0PrxU6xWhjB7y51Ra7dl9z2jd3ieesGrXjjIe78we/oN2fZyy+yZDkkwXtjpv3n' +
          'eqIFhrT2M+HsA95y1nX7v3HFRJDuaxfe8mU6wNFqGVM/vftp8VCXLNGGVH0TLS00uLBpsC6JemWk' +
          'MHY9pReMdH8mSEfuDCj3ooJlR86fTALzU67l/wBhmonEBTcM8zDXbr2s/YzLQszGpT4ix9sTIQ1X' +
          'B35lK3mMneYPr90Argoso2zHRH7eZoSBuqvMKALIofwzEMYjSyrYDvr+kozANAg+lZwBS36VKlRV' +
          '18NwaoTftPtFwlja10/cudB72D2ho2aCKae7Hs2OTGhh94KqRn2gf7cV7BQWuYIxMaRvWh5I75lI' +
          'Aquta299+xM27oGrQbdILnO5yS1m3bpEGyUGsintAL0Xi3JQlF0ZroztyZP1OYFhuMF74mTkr2u2' +
          'ZReioDLf0qPgFk/YlelaHZ2gy1xHWu3llsIAXuV+yBO53G4UEuUqy71Hwdz8+Zer7zuAgztDMahf' +
          'i/JKs1Xmvn7HfvDpFqHoQtjk0/UEbgiFaTMUo/US9uiSyBds1IQ7xgfo6MKUotvg8/ptL2QPSEPU' +
          'nl4IAsdD16+evrnuIsx4rfQ2hIwc9/Z/MC2yMyLzBQbLGadcjyl8uB3iutaSwNOyHH5nWNUNkrrj' +
          'FQIFNIDQ3yS+Jm7qZpMmpDbFttA77qJpGjLC4KOw5IMo3FiX5nz4HMYrdg7JDJf0TFcPRjUJW+dp' +
          '3KpmfYIUK2h6AgGrBC5hX8UffaGX5lni0zsWPlnNcdDowuq7QjdB9xsmmjNGZXWZHu+5Y3A/XhZ9' +
          'h8yyrd+fUqPvEZCGx1hgsH1KkB+JtzJniHA1xxDGrd1TD3GxctblccQWCw2vaBal0xbFI5dz38HH' +
          'oTDe/wDaZkrlxFfag/MzleAruLm/rp6yB7/d295gwo0Idg6ROvANp8pClJuJOplO40lZuCNV1PuW' +
          'LWI7o64EKgO1t605rDzMpUw+vDKVWDyjCe0XM8wUlMtL+pRlhyk8szwAzG2lhNGVcXNOttd5tFXD' +
          'EjYeUHA05hnh1qppK8ENIy00weWuGXVGokeVqrPmFDWuSVsCH3q9GJ0ZK146O8rI0juSkhwhqX+P' +
          'yisFe7KVUcSh6z9krrRftKhWFgPcM/LLc7KpaITpfU19sSxGGN1/RFQZHA4hQI51nWVJGLMDhZTq' +
          'acSpkkoXgZ/3dbwtjXbBi+1RSQdh7EWfddgHND1Ieien2HFwK9CtQ5G3kv2lwKnkuADB7xtHSiY9' +
          '5cszyJVMactoDmXDh06t6JU+lQVWDEaVtuczkw1JSTLAF6yk7UPT/REucFqEHGb4+EZT4bS6ZmSj' +
          'qkte6zjBvUCFsAt7QdTpZ3BMQ965Cj2tNek/bCowAHAs/USejTpmoPmTX7nJLm8VYdklWZWD+8e3' +
          'aUZvTIh04l6u/clBhwqkJTR7SnG3FM5hCBb75gGmSvmXALWa911mDUMuUuXpCFiMB05hzEAmYxco' +
          'rIWLRXmH1q0Bh6zDN6it3j1zezyKl8sdeGohF3hwQqSEAxdRrc1rEfehd7L8RrjQPr/CUw5ww1B8' +
          '0NOIa7BbowQb6bxNFuB2GO1+ngLv5CCrl+YM7IcWHV6awL742NfyTCxA94BiU0MrX7CUGr1iM5RY' +
          'QLVQ/wBs1yV56fuJx5nPf8TsCRbQHBQncByqoWbFNDWNXapXhMYOoRu8OboV+4e9GpvgqYwNVg/M' +
          'cVjKqPxGEo2LkIBXVNtsHaVYviBdxQpiYNjNmrY6WuA4Zfyk3nT5CVSWbRSlPll6st4Rr6SlUZ0V' +
          'DZqL1tG8s6OrkYI4Wkhs31fiWuH8B+rgK6Wqa0H/AG9CCmLk7T97wqy9WE4047M1rcCXeHVLbY2I' +
          'oHifqUmiDFrrGi6eC4hUKsyVL6elsAHUY3IL4mmlkmSEs2l1DMrMqN1mCsmtORmi3/Qs0C0Wv7pE' +
          'Moqdaz4Ea+fwLSO3NzmNO5NpximbP4OhKI0uTGtGCmeelVKEuwvN93z9QWSRHCw+cVDBZzE1VoOk' +
          'Aw2O7vNSbK12JoIungh6KNa+SFBAz+uTCEtl1NPEOEYJpxM7yhmE7pqhpl9GDTMQuC5BhTiAACrO' +
          'u/PR4jBNRkY0Ze0uZvxdZ+hiwoAxj0XU0GZOAPYBiwKmPVLcxgr83xMta76vbXxCAocG73jo8Tw5' +
          'Tgfnu8zCjLpdWajOLB+Nyo1DFbf6S91/wfMyP+HHGkIFNJRyjyjKUtxprWaYg+ltJceZzME3iBae' +
          'IzROok1SuYuWfYqWBLGq5TanXnRecQMKqyWRr4JqLp2itlW+/wDcRNrFdGlvxT3hGgNvqHlL4FbW' +
          'YD0DSDb0j/O/DU61t3L/AAIhsiPbhmNGqVa1nUm93B9Vw9PHptLVmJL5muBb5P8AtMakowaj/wBJ' +
          'oTXVE2I+lbW+4eJcFy+NfaUVK7OINrv8AmIZcXuP90mVRfW1CNR0TvFjtMCpU1LslSdx19pZU4Ba' +
          'DSfNy0qqSZgoF/MMcQaXBzxNt44KqY/8M0JcyLewqkHdmY3FXwKviokqsaxxhVbutH8MOurF56XD' +
          '8w2bt2jLU2lusHtLAMRC1msgy/VeGGQtq79E34QIoOmJtRpBDKUoccg/nmE8ezYA0zpkZReTrxbc' +
          'EkdZYM63riVu2FjSa5esp9VscjUvE3l4gy85lSKxY9OKANCiKF5ZFr6Lht0nPwwKdEBzwfEACJeD' +
          'l+JYUb3d4BDrF7N9N3tGaHy8v+fcG+rvdZlPt6DJZp6HE1T/2gAMAwEAAgADAAAAEERe9ASCddCc' +
          'oU+4chMZMXOaq+VLGOE/XtPDP9X7UB2ISb9kYCbICkHZaued1GZwUnEl7HYBxMfymi8lT8HncPF+' +
          'mgvGpYidUuF45DiGVmBxzUQmL0B6Y0800LYETrsX1fWaGt++JWsCSxyNUPxklb+m1AtzN4Up7taO' +
          'q86hpX7AArX6s1hQvw/xxGgrpHppMv4V5lSqupJkJS8W7D5wD9MktpfNrTz1xP0N8MHCMusL3LM/' +
          'J/ILFf2JC/ypc8SswP/EACIRAQEBAAIDAAICAwAAAAAAAAEAESExEEFRYXEggZHB8P/aAAgBAwEB' +
          'PxCzztlknpbvMhO9I43TcA3qdljyTHgLIIsyW3VvuHbfybenBcHnqA8hh/uGPnLIIMNtFzI8ZvXg' +
          'umDdXmy2HCHZEPkYeYblkh4Ln9vGEkP7IRR9LC77nq8ha8/cQgxvUwBmXQ/y8BhPTH1OisOF86Zx' +
          'CPLHrIn3doxjXc5ze45s+LMmTd/EudYhnvweHIZ6hjTtYwyeMvY2ze1yXHCtmJIi66n5dLtB29zw' +
          'uTNdZtxwt27WAtuC32OMWcdUl7mCPcct8R1sej3L7nGzniwDMQmzxYkP1ZuT5BYPMHH2Hh0ytCJY' +
          'BLAZMmGvU8cWQpaJ3vN3XC5cJ5zpBZBQP2c492/LfmhJx41fl1dAbHCcMT6Lg6nPbAupZ3Zage58' +
          'xgbQ+fmAXk7iNRibS1pgktgtuyOu26emYgY/XZhjeO8gwk5lg4IYaz8LS9evln9Eu4rFhkTm7jri' +
          'G+pAmNL9ZlyNuevLv+K8htWOTm96ckXNxBBHwsy6GBk8n7lfs/k60s5/5ss4iurI2NY45fCc/X29' +
          '+DUeTENi5KZudsnNgu4db//EAB4RAQEBAQEBAQEBAQEAAAAAAAEAESEQMUEgUWFx/9oACAECAQE/' +
          'EPD+fvg2Twz1/SIz6P7ydOMeP8NseiRDHn2ek7x+x/Oz9k5yKb5nhl8GettDfR822XJOkH9jRDfZ' +
          'df8Ayz6hnY4PHzMMst0ZLzSEdsIbDbOkO4mmrYeGW6U6EtxbxJFhBCO+GfyOiHOXQ5mbhZf2Py+u' +
          'HW24SkxnpfmgByzkbET4zn5ZItXxbUP2LgWBuQ5hPzIFq/fG4oCceXUYvbPGBDo3CTmw35Zb/sPj' +
          'DTsVct3wFwjsBbqR8G+b/CbFNW/l/hf8py9i/Ahnb4h2aX4ujS1/ydt3wd8AO2zIck28mVmuJU6v' +
          '8ElEtEJ2THPIW8iH2fEiysA+eLrdWQL7DRLO5aOvyz1JDxk/5JEOsj/YM6zyf98/Y0tOWHD+sGNp' +
          'qs3pPmT9me88A7Hjj+EWLTIw5GCzxk8L/8QAJhABAAICAQQCAwEBAQEAAAAAAQARITFBUWFxgZGh' +
          'scHR8OHxEP/aAAgBAQABPxCoArAd43YpR3iG1jV9er7ZzcY2n/EgEJZo/UPizKXtWkB3r/sT2hgK' +
          '3Mge9m11lsmG6tPc7RAGEljvDxEI2Q+fo9T/AHaOQ9fEfZ29Qhl43H/OYvV+pQvB6CZjWqqqeWD6' +
          'hhlDGo3ZkTbBERKRGVjm76BH5PbG+qMB0AaZPJjTpEt2FTRCuBlml90GBBpzeQPN0O9g8jDEF4HJ' +
          'mh7v3fWG8BB4KWcK/J5iU7aJsYdYoochTQ0gNmg5A8iUiYmAdv8A4pvUC3aoNduVHd38H5YarwEM' +
          'TuPiddWDto+pRUcPuPe3d9V+4UMdf1HWGQ6kTQLl3FBGPz/6/MZQdhl3XK6I24VldN5i5iMtrxFS' +
          'VszP+qzkjdqGnKxHSdmcS8IF5Oj1v5lQLXeHd/U5fJWsF3QRaxY0/wC2ckWUmKedDN/h2lKCVRtx' +
          '2HsCUBGR23dqjk1eN1FAmxRVzFOSnNOTXEUBuzopwPUqn/JSCEpizB4aerCFvcsLTeoFcL0WOaxA' +
          'KRMInW4C5Wcyiz9EKo3QvryfmDa5iiY+2xDDpMxh8gmau78kUXHMIi8I1tWHP++4FOeNwG79njve' +
          'a+TvEmAcst/YOktI0Ut5K7MYvMAFVjsefP8AZvSM8LuXZ+mKmGOn8j3Y0nMYcDxXTk9cRHSwgLL4' +
          'U6rSnPUR5tpmhfJke/5gfhBo9BdDeM4/Epp0TT7QW70katowIGNAeOI5wTImCGGSjBZhoPMbPawz' +
          'LCaOTlhiCZ5WuNPd8WOkCngt62+VV+XUhhEzVyzd5R3rX3EF1kt/3zKo5MwD9Wh4wSgQ2kyVgHBt' +
          'fmFqrmNhw5hQuWvoNxKRan44fipW0UfYPSDAzp2r1OP9xELlDn3+peLt4Zu1YxDzl8Q1tFler9GB' +
          '8kZhVE5IDuyo8BT2hR89oQjgpaFWHS6VlL5gtBtsV6ZDwF7k1Au3pMpe2OxlQ0eeRvhI7N8LJUha' +
          'rUN3plnCQ9ui4usWZRqtJspRkXVaLpopiRvZxSmOtkdyUiXFWmuf37hzLwxYHnX/AFYqHdPiI2OA' +
          'O9yheCHlt/ZGpZLDxqGqnsrPq/1LCTVMB24lOZQxgSvgiXGAUvB+7R9otWuO3+6R8BtnF9a34mb5' +
          '5OkCCjWl79f9+5shZH2zWojTtt8d12ZgmGy9nZ7yx5jNOTT+oGzXMC/DZ5juk+FHFwrut25Wi/BB' +
          '3IIY1BZQULhRumKNaLsAcRTbmqdxpTNFkQHwIidHpp45FiI75zxk7QD9liqdHrxy7So12bq/yhBi' +
          'PZbzBzjUdU4OHaA9wnor+QlS2H5suzAjbiCnbQHxdQ2tZYNdZYbSTen9ioBPTwGSKBBX6jUULdFf' +
          '0sehzdIaNGzgbXks9xnIByB7R7+2HFTCJs+T+wGzhOjhPMtGy+pCJl8VR3sZ+l0e9/8As03smn0Y' +
          'ZYOQV7/7L6QyNJQYFrJdi83LNhW49N2kcbBovM4/5E4ofAp8JysQUVAq/wCJijDZBYFU+zdaOCVq' +
          'gudji6vk5GUYfRxLaHcsPFmmoFdyUdWNJLglxL0sBXeGfA/MVHh+oQbaAfMRmhbMwroPNr+oZTba' +
          'a4ss/cFpVCVdPHss81FFhLplgrLZ4jlch+VQbdmPiOt+nif+xpwGBSxFOwcXSoQM4pkS4t18uHLN' +
          'XRuhqWT07o7rJamop1Lq6dmdIlImERI3Z8/2AFsRq8Jw/ZBxpiBwdn7iIFKWed/2KEGWPExYXNhX' +
          'LXw+mMvCDaOD2U+YCTyrYz2VfKEIKPOq/KEqiL2gh7tg8tzrEKHrbY2FpVQaFJu848B7eSJ1q3ZL' +
          'Q4SfIYmYk/AfZT7iUqJz0zMC60+ibvf8CJZ1ZV6QZxZkqOtlPusfTC2al2Jx4hZTAsDRy+d/Mqxi' +
          'l7UIh0F3+v5Fq7QDttfVX6YDNbB1bL+AhRo6Oh3jk7SmAQOD2ANpRhHFOdlHBLXs20QrCrQStI10' +
          'HiFh1LCyJ7kQYf0xPz+FFdV5yQmnR9cywiCfTKm5d+L7n4jZmIC1qB82j9og7PdQAPRAHpglsX/M' +
          'CpqKOKg8WmUpJ7MCgfZlSTK7EmyKwyYwE2Wr8YyHSgjkNNnlqH2+E3PVjqjpXywY8q/cwF3l/wDL' +
          'SjMeU8MzIAfkv4jW6o2ascPVAhTY6esWwNtx70hk3LLLLHss9xxWp5LDH7ChaLJ2TOQ37PqKYdlv' +
          'v3W/qXtwtlDZacmx53sSWY/KWDr8uwl5qmPXNocLvwfiKDZsAst48Z9QAVVKDk7+4+Tg/wAwAgCF' +
          'K5mOSRSVNZSKzrqQgHL9keB5UlFANwTCOU0yvFW/dvxHsdMXes8nLil4pOKIK6rFc1Fw6sQtAL3Q' +
          'R605Y+KE8AldgEdkgoBxiC9No+yZwOCpUMbH0v8AYM8uILl2muqR6wPYD3MNYDwHH8nEm5iW4pHF' +
          '/wCYDwwv1KfGahkFtqXVKfiNPrBaxlXyD0Syx5KfisepbbiKSkqXY8PaCmILwMUUocNZLPb4iuaX' +
          'FEfomSotuGhZL7YOZQ/lVBOaByMBar7zq7h/JcLLa51/ukMtiRVkeHPNVFhnELGxbQexze46aGB0' +
          'oV2rniGYLjEcg72ymmxwxLZ7X1MY1AF/1JSceKp5hTQ6Dfkv2MzzWC7Sgd7l+mLKgwHX+0JaM11p' +
          '+GW+c/MFb6VDW3Jjyf24vD8xpv6IzJHD1sHhs9EEqYMmuF/TAILeR5OkHWhUtNhKadLI3QhWcDx/' +
          'uspiJdfaPsfYSsgPe8uPSt+5QQNqgOq/UbiKiH4MO+y8EtEp410o2rK6GCjEEN2WXrVH5rE2IQI6' +
          'mt0Q3IoTLTjwXGBPS3odWhqNhFqmw7krah0VyYb99nmEaSBVk4Vj1zLYNVQ8qwUFljIZgDFTQ+Ko' +
          'FWq15SvlJbKJc2FQFmLVmI2sbQVTlEtOnQmJcg2tfwbO5GUDtpgt71TzCiSxOb/C/s5ep+556H3j' +
          '9ysK1WXzKldWHdfgqH6r3LOgPZIGaFUKgIdUw0dGBIubZldJsHVr1J/IJZdeNtofSd4dms5E0/7p' +
          'Nqgvdp9CNuggPIop9zMs06BJD1MSuDlIHTWZDdG2isMflgQFtgY3gt9tMWQVgFcHX/MTzBJdYhQ2' +
          'BvNOrqCNdAFUBL2lLjiW/nZwZcZ1XuFNCp+f+x5s7yzkf8Uiv5EGALbcaqzqxkYfc44E1uxUmCY5' +
          'xCUw9lbduiw3QkLmgN1CgrPWNLwhrLjOuWUrNHZYAdQXu0gjQ20nDy1E/GxlHH6ZHQOb/kWhygee' +
          'JjPS/P8A2AYc0wkAbR/9Qx7mWUwqpLUy02oy1LmRNYb0GPRjuzMwkq5YeQs8EKCnG0xYfCrPcCrX' +
          'ix6nWGKWKAr/AC/+Ria1fVGHXIzcKu6VD5Vb3EIJc8l+2GsYFkWsWOqr5dRQTjkzuBhzydTpFrHL' +
          'JQxQOSsc3fuaIWNardhwBapgssVq0CCNbqmDjMX5TNEbunDaxZkb12Gr+patMI38RrraDlQYRlO7' +
          'C1q74FR76SpC43hUeBySrvBQM6abFoG2QHLrPWY8pjBqMKZSg0LyNq8mdfRA/lgaG2m81lPAkpFs' +
          'lWpp+L8AOktW3WI4x/duACcp+oxcNNJU5U+RB+YqH1X+9TF0DFt0e3FYXBviNQLxulSLus+bhsJc' +
          'UnMJEqrcCu09KHhrvFSqGDVw7tidK6QUCOCvtvfth6TK9Rlcqy0+vMcwpE8kp41bjGoBTgoSkoSg' +
          'VS8eYdcuOLbWF2g3lTVROwAKL3TV9YcqFDDC06Eb2VUtq3he7EqDES3eiHNeNbL56zEIpegJ/UUG' +
          'Dcn6Av2w3ZaHx/bgCFSGgKeWz1K2cy0NUPQHa3pA9ciCzhBzF6MFpuHmguepLnJMhYUWltZjMpWt' +
          'mBwlNPOX6a+WUShPPKL8USnCFNCs9kHuJR4NZjkDxeFr9xrWWjMNpNr2hrdH3DZ9MpKChEOo/wCT' +
          'PdPaWPBiVjic2u/afIQ/hT8EGhfNnzCn2NAHvj4uUEYS9o0NANHJFA52Lg2V08gM6qXB47aFVHKF' +
          'F2l+ZnB2iW+Q2omM8r0hCBnPwdAOOvXmBTKVFklgktk6nH1Mj7i7Tn4CehDaATd5nsXL6kVTjeJk' +
          '2pAuXNlNFcdIyLa6sqrXsS2U5dXyf0FiUiMcFS6p291QC2cM2XKswLsXAYBaYtoWrhcUD5/kp7lC' +
          '8TUc9438N9IwcrgeZQzn7B/7Okv7CM8sf+fmXU5EqBxdPmMn1iGDmhl3N/OIALFx5BP4I09SdCh7' +
          'tgUcxs46HnsJim1A4WqELQTcAFCbGl5DtBbBlbrU/sHCZr7NWBrZlE7TA0gTO0N9korVQAABgDAS' +
          'qlYmk1jLpmUqriIMNbTPPMuWBWr7djuZKDzK6RuNCa79WiNtCMDQv0JrxBYwNPLDpPXANfXe07C8' +
          'Maou8gRFg57rtVt60GMYYIXI2I46kDhB0hP7FRBO3i6pXGCb6dkZsA9EeUeKPupXRulnnB+IVjow' +
          'VZWY7Vb+o7jW/wBpwt/z/kqpje+rf5shv9hf0IX3zHJdCgiiWBkpYG4CtpeVeAMq7VxM9K8SuRe6' +
          'aPcuqcAkrAJQox7lZK8ltP3Ve7qOndwrh1k76kRqOVRoE88/EMbY5lhHHBHC/LsunqXBsCbEAtfi' +
          'Bg3aLGkegDHNYm7bsHJsrGVnfGghMo1bvZUG1plL6TJtCG6owNBEqQlh6iKmOexG7Bop1zCNRPnX' +
          's5r2bqBVSJsyUB9QMbwJKKandF9bOKi5xFWuxLYxcA8oj/YATLe8m3+epfAxX1ZeFDLnr0iJKpmt' +
          'uB+GoVvkJGcPxBmzWMTFVyjtmjFECaHBQErl+AWAVkUBaL4NDyb6yxT7UBpDm29XuLU/KFFz4ffi' +
          'AgtQKCWEzdzDp09DzUQcyrxGUdImCJkKX9OYDFgisNiHXLIZzTUwzkUZLeTdGXnpxRLGwM0a5OlI' +
          'fRO58JHGBY9q7r4GaVHx1GLiwPtlCZOxC7ZL3BsLdlQhol3XqJkv807mZECKU2AVbAYfBslP4MRB' +
          'uhdFgtzDJvK/LKqrTR2f9qLgE06jN/ZKlBcqlWuSLVETJFVFizdsI/2ARQo0j3cd/mVLkX3vXYR+' +
          'eXMTjRdsA7tJrtRi9whaRRIYywL3BNPFHxuvV2wwVGvF9ZqZhbcFSaVfUlXiEj2ySygoOrQvqdUz' +
          'xiM2FDUuptvIiyYVaKDwMelaNVibO1hEwCrC1ouVtVkA68TWIJ5wGYVMH1NYfuw7Rj3Fnon9luf4' +
          'MKEWqiwXkbBKQERlnS2HQ8LpqjQ3VhKrtWY+qWAvNt19MHDUidD1ekgWUoI8l5ISgclcPUf9iDmp' +
          '+VNYhS6ASke3/sXL4RMuLTo4xj6mceKXqK49hA5z2HnO5Trto9Y2LatnEb7JqZSd4MQoO0N4mVXw' +
          'ZFgOzTcUUjuMPRgq26xqVDdOP/B1eA6pAUdiWBj1H3cFAYj8749WEnsPdjLINpTwX/IhPKLONEPT' +
          'BgZHT4zT2WLUDANtCyutlZ7ymdNM/MJzTGmF7xeGcvNQ6MF1t7yNBtZHnNRlnGm71g+LlwYCKN+v' +
          'TA5Cd941A6jMjnqd+0D12OBPH6hDKxsVr9kaFuCg8yVjzFRLgPoqZmggi2ttzSvfDcKWG6rKC5OH' +
          'GHsjB7uONEwQYYcw1HJSCBfzYS/JDrw2E/CSoTY4JjRUYYdpQHLA92TMBvyuO9uiXEdUp+Yigq19' +
          'kfUHNsg6Nj6RJeHyX5bfqoG2F1/naD6ln+DD0cR1tKDqB6PEEym2DOW/Use4jGqaC8bCfZBd1Hu2' +
          '2B/xDD7DFmL+Yk6M2Vig4+sRZS0B8CoBBAwOTye5ckPm9/0d4LrifA9R4Ym3erA8n+I2qDZfpzCt' +
          'sbH4f7EpsGLzdRVIG0jkNWPN4Ye1BxSsUKHvpTT1SgpxCvMiBwFw/wAQnTG3BwbesSCRZWuL5PGY' +
          'HbkNByCQzviNYQMf/EutlttjxzHQXwLBAAUBxNQDh8RkBl+6atObAGNZaGZ1RFXIJzgX3ELMNgf7' +
          '/VKy0HABXYyewQzXDJXSdtntaI+GlzKxGprNFOCALAOc4JrwdkQ2HnYPJGpZZ0BR5TEQ1J11fRHr' +
          'xBSNS7PVqJS9DFcOboA83ELj0sOSYFKvrU1lrg1z/IprsWg7O3478QhhZngIzGMBKV/EoAMK8Udm' +
          'IijK2fNH8IqNF1jo93ljxCsXdRNQHrOVqqoTTeCVpt9sq1kGK+ohQmwUJaNWAGCsQLVVRRl3t+4K' +
          '/PBuxxNWjTxKSIodWGnJ7iBsT1ATy3sfkB8rB2RPvZHa9OgaAA1GIF0t8w+PNAqog+X4jHgR5bdP' +
          'XCQ5LKK9n7E78R9T0/MtAdwHGZ5L9vWNutrAGlQLou9Zixchubfmm5Y11tgnZ+YE29q8mFyAqzYU' +
          'iGyku7BhpHFS0mvrISwF4MHQJdAmoCBjOng6RO00IGeiuu+O8B7whEQqWouLNEc7AnRTkyAet2Sz' +
          'uDaCroKFa9pRk+HD98fMw4Jd5bwf2PSDZimc8rvWMd5WHoF0XZlOEw5Lj5hBW4BRw0Bn6lbIBy4l' +
          '1MgTFEWQBH3KtAEMKHW+kUCIDen+3MAFRLYGPo+YdbhYV2oEa3VQ2FbleyGyuFea6y1XttuOoVjG' +
          '6JkJL8xVSazyNHiDbIulf+8ytTNCihfdHzRu15Myqvi4E4xNDR8KqBCQIm2ilVJMaAfVVpGUMIlJ' +
          'u5fyFLimBwuVPLGpvmSPatO18vEtIJSRdBcEuV7bp6ec9ZRuHRYFMtCnpUpVJgW2sUNwVFMQ4lZ3' +
          'UVoUS6XvZTMWra6MLW3F/UKiqeFkQmioOKlmeFwFIIuqa1iNtKiGqQDbY1wHeYWRsjw4BARn5LwL' +
          'abZmScEq8iA1fzBVA0u0KxZtjx41cIsvxA19i6mtXqWorQoxdq8OIVIXJWmuixcC2BcYr/nMVYpE' +
          'aEWvy/UNXLhcK728WfWJQJLtagvLIr17wCaZVdvN9f8AwgVTWhHGv5ECKYGQV/DB6BH5bEHi/UWH' +
          'sShXmvKB7mn3BV0NGlYXjGoP2ga3HOnJRkiMdEu/hAXo281A9tEqvnjHqnjPN+gPMMnIQWHFuvxL' +
          'EQA3XnOXLBy0JBdJM+mG/QttWapFrbuJRHpmBJSacV1Zdl0wYmQtaab7whxOcFGFvdSxvfLLFLFk' +
          'G3ul4t2q911L/pVZRWLALeenHeLhRY5WNjfPNQHWMIHYAUdoVVzIg2G+sCS1bKnKq7e8ZzSm8I5A' +
          'TOanKJhq2y7Wxye7ioAYr7EqBatFH/pHY7ruNi/WF0FYMUj3BYV1OIgi5bFq6b7/AO5hSkNqA5lj' +
          'cLi4Sxrw/UtikYgzJ4KM8wRdu1pJ9jnqGLxDNK3c8HjlAbMsG0FlOQs1xA53sGooYCAF8jyNIKlx' +
          'S87nzyZ1USsXk99Lj0u4peys4xX3KCR8ALX9S8QErm9+pRugzlMj9oh2OUowtP0s2ylU83A55mix' +
          'GWq1lwA7PapVJMZQACuTTFaeKULUL2ie/eWC65uK0zORbcwQowwWybc9o3rw6O8o3TbPEOl2SGwI' +
          'iX4hiD5mKUc/JBm0RVkRaru/mD1JjYqks0bnaPZlh3Bi6d+YeGigaAJ2M37jlhpK4a23r8ynpdW1' +
          '73wKfklxhce+fyx2KRGyuXFOXFRDajmSNCcrquwgokxruqjsLH0aydBGsOpHSFsG83C+uJggYXkt' +
          'e2OyQKLdZv8AUBBbLe8ARRpvJ+cQU0cESk+SGoFqTwL+4jhVKrqr34WXdBeWtQocd3MssoQKlDlu' +
          '6/EBlLWoo1vcNtqfyJzh5gFFp5gxyYqau6WPZetQkA8ZYmxj3FCQKNKsJC5/SGujawZdtWlnMoal' +
          '2hO3pwODIxiFsNzXa9YPUNRS6FFgWiuMkwfUQPyGw71A1gFOSGvgBXaJ7sxQjVZ39Sx6zCMoS6OO' +
          'hh1hgQSJYO7+ELefWM7NFdBvudx1MyJkLXDuwYBooVaplPLX5jADBmNibo9QtLpUExwYeqB+WHWo' +
          'jDQK7VO8ZF3obPoTKA+e10p0rrEkYWGQFtbbWJUVzBWVQwVtl7GgJ5ltsni+soGy8V4l9RviCKus' +
          'q5XMGQUwHAa5xEoozqXTbsjRQImqrdcvbvGxKDBIob3Q101mNuqMrMjpM6qFcEFsBx4hz1rrgW8F' +
          'T5hJaF4Cpr+BHQzZjxcdltAmUu3pnhLxwMaagHUtd4sAV3LtdPbEN758eW+i/RK9N0ZXl5YK4ctE' +
          'HIKfLAAXvMdiKVbYcX6qE9gtTtU+oXKAeixTgqi7eYY/QDZbFDBz8x7ODi4olWdQbbsg9Ll+iXGj' +
          'rEWNfccNh2vrLWMJSj3jaEQp54lztv1UQukKjThviMLpMQAI19jtKgea1/Y8YQjGqwX4xnIe+PZt' +
          'YW2nEsHR0jcuumFB2OYgfySkYAqMWsftLrsdYe2EpQPm8XUOa5wcZp3tDt5hsPRPt8aiLRxwlIGH' +
          'B+4pTW4VKriiXqNLTUoG7Rb2YlYKtgh7U+Uy9Mm13T9kyZTTekwS5C88yzkGkxzESOV5gaJSoDVt' +
          'rcDYK61HehjisNkzWq9SnjrKp0LkrxGClqUsy3ViOWDt6TB7obC4qKehqyW2Ci4J8K097gwCAtmk' +
          'rV5ut44li7u1yTbotA7rzHcVt3PRHIab5O0vUt4A57TGWzZovTIUDDKvqttVwq0cp2gEMgL9/lZ0' +
          'Ytu3vEXFS4vzBKYxLLcExahbqhXR0SsPo10hh9S00VVeAzW4CrtW8il81dTMpprRGZxVdoqwu/kl' +
          'WCuOhyzTw1ceYy0GVaF1a63GdeUS27+Iro3cENIlXDVXLuf3ENQfEYXC8HWGbALusCGAqvETm3aK' +
          'TauV8zsgKaxAdCI8MSV3F8QEWjNq3uJfcwej9mvzYacpejNl0lUtS2q9WVgsVA/BU8AOYjzLGrMt' +
          'OgIA4pBigXlDfx+Y3Eyqeh19wFbWjrKUGGB69WGHEXOu8Ref/9k=';



    const PHASE_KEY = {
      online: 'statusOnline',
      starting: 'statusStarting',
      restarting: 'statusRestarting',
      stopping: 'statusStopping',
      stopped: 'statusStopped',
      error: 'statusError',
    };

    const ROOMS = [
      { id: 'overview', nav: 'roomOverview' },
      { id: 'settings', nav: 'roomSettings' },
      { id: 'diagnostics', nav: 'roomDiagnostics' },
    ];

    /**
     * The settings drawers. `fields` are the settings that one save commits;
     * the relay and access drawers have additional scopes of their own.
     */
    const DRAWERS = [
      { id: 'tunnel', title: 'drawerTunnel', fields: ['addressMode', 'keyName'] },
      { id: 'relay', title: 'drawerRelay', fields: [] },
      { id: 'address', title: 'drawerAddress', fields: ['fullAddress', 'regionMode', 'regionValue'] },
      { id: 'access', title: 'drawerAccess', fields: ['psk', 'hybrid', 'logAccess', 'verbose'] },
      {
        id: 'automation',
        title: 'drawerAutomation',
        fields: ['autoStart', 'restartEnabled', 'maxRestartAttempts', 'restartBaseDelayMs', 'restartMaxDelayMs'],
      },
    ];

    /** Settings tailcat only reads when it spawns: saving them restarts a live tunnel. */
    const RESTART_SETTING_KEYS = new Set([
      'addressMode',
      'keyName',
      'psk',
      'hybrid',
      'fullAddress',
      'verbose',
      'logAccess',
      'extraTargets',
    ]);
    /** Settings that also change the address a client has to use. */
    const ADDRESS_SETTING_KEYS = new Set(['addressMode', 'keyName', 'psk', 'hybrid', 'fullAddress']);

    const zh = {
      nav: '远程访问',
      title: '远程访问',
      subtitle: '用 tailcat 把这台 Harness 接到任何网络，不开公网端口，也不改入站防火墙。',
      surfaceDesktop: '桌面版',
      surfaceHint: '桌面版关闭窗口不会中断远程访问，应用会留在系统托盘；从托盘退出会断开隧道。',
      surfaceWeb: 'Web',
      roomsLabel: '远程访问页面',
      roomOverview: '总览',
      roomSettings: '设置',
      roomDiagnostics: '诊断',

      refresh: '刷新',
      retry: '重试',
      loading: '正在读取远程访问状态…',
      unavailableTitle: '读取不到远程访问状态',
      unavailableBody: '插件服务没有响应。稍后重试，或到 Host 日志里查看 tailcat-remote 的报错。',
      unknown: '未知',
      never: '从未',
      none: '无',
      close: '关闭',

      statusOnline: '在线',
      statusStarting: '启动中',
      statusRestarting: '等待重启',
      statusStopping: '停止中',
      statusStopped: '已停止',
      statusError: '异常',
      statusUnknown: '未知',
      factViaRegion: '经由 {name} {id} 中继',
      factUptime: '已运行 {duration}',
      factWaiting: 'tailcat 正在建立隧道',
      factStopped: '隧道已停止，客户端现在连不上',
      factError: 'tailcat 未能启动，详见诊断',
      factOnline: '隧道在线',
      uptimeSeconds: '{n} 秒',
      uptimeMinutes: '{n} 分钟',
      uptimeHours: '{h} 小时 {m} 分钟',
      uptimeDays: '{d} 天 {h} 小时',

      start: '启动',
      stop: '停止',
      restart: '重启',
      rotate: '更换地址',
      rotateArm: '确认更换',
      cancel: '取消',
      rotateHint: '会重新生成 tailcat 密钥并重启隧道；旧地址立即失效。',
      rotateEphemeralHint: '临时地址每次启动都会变，不需要手动更换；想固定区域请先切到稳定地址。',
      rotateCaveat: '更换地址不会重置门卫能力，已经通过验证的浏览器仍持有它，直到 Host 或插件重载。DSH 设备管理看不到这些浏览器，本插件也不提供逐个退出。',
      busyStart: '正在启动…',
      busyStop: '正在停止…',
      busyRestart: '正在重启…',
      busyRotate: '正在更换地址…',
      busySettings: '正在保存…',
      busyDevices: '正在保存白名单…',
      busyRelay: '正在应用中继 map…',
      busyInstall: '正在安装…',

      noticeStarted: '隧道已启动',
      noticeStopped: '隧道已停止',
      noticeRestarted: '隧道已重启',
      noticeRotated: '地址已更换，旧地址已失效',
      noticeSettingsSaved: '设置已保存',
      noticeDevicesSaved: '白名单已保存',
      noticeRelaySaved: '中继 map 已保存，地址没有更换',
      noticeInstalled: 'tailcat 已安装',
      noticeSidebarOn: '侧边栏入口已开启，刷新页面后生效',
      noticeSidebarOff: '侧边栏入口已关闭，刷新页面后生效',

      ticketKicker: '配对票根',
      ticketSealWord: 'TAILCAT',
      ticketEmpty: '隧道上线后，票根会出现在这里',
      ticketWaiting: '正在等待 tailcat 分配地址…',
      addressLabel: 'tailcat 地址',
      showAddress: '显示地址',
      hideAddress: '隐藏地址',
      copy: '复制',
      copied: '已复制',
      copyFailed: '复制失败，请手动选择文本',
      commandLabel: '手动转发',
      localLabel: '本机地址',
      openLocal: '打开',
      qrAlt: '配对二维码',
      qrUnavailable: '二维码生成失败，请直接复制地址。',
      qrHint: 'Easy DSH 会自己建立隧道；没有它时用下面的手动转发。',
      qrCustomMapHint: '二维码只包含地址；客户端还要设置同一个 DERP map。',
      qrToggleShow: '显示二维码',
      qrToggleHide: '隐藏二维码',
      qrEasyDsh: '推荐用 Easy DSH 扫码',
      manualHint: '手动连接：在客户端运行 tailcat forward，再用浏览器打开本机地址。',
      addressHiddenHint: '地址默认遮罩；复制按钮始终复制完整值。',
      addressCredentialHint: '地址就是凭据：拿到地址和映射端口的人可以直接打开这台 Harness。不要公开，也不要放进截图。',
      ticketEphemeral: '临时地址：重启后地址会变，客户端需要重新配对。',
      ticketClientMap: '客户端还需要',
      ticketPort: '转发端口 {port}',
      wireLocal: '本机 Harness',
      wireClient: '客户端',

      pqTitle: '您目前还没有开启后量子时代加密',
      pqBody:
        'tailcat 的混合后量子握手（ML-KEM-768）没有开启。开启后，即使地址被公开，已录下的流量也受后量子加密保护；旧客户端将无法连接。',
      pqAction: '去开启',
      pqOnChip: '后量子握手',
      pqOnInline: '后量子握手已开启（ML-KEM-768）',

      stepTitle: '接入这台 Harness',
      step1Title: '安装 Easy DSH',
      step1Body: 'Android、iOS、macOS 与 Windows 都有安装包；它是社区的第三方客户端。',
      step1Link: '下载 Easy DSH',
      step2Title: '扫码或粘贴地址',
      step2Body: '在 Easy DSH 里选「插件连接」，扫二维码，或粘贴 tc 地址；隧道由它自己建立。',
      step2Whitelist: '白名单已开启：先把这台设备的公钥加入设备白名单，否则连接会被拒绝。',
      step3Title: '打开 Harness',
      step3Body: '延迟稳定后直接打开。没有 Easy DSH 时，用票根里的手动转发。',

      keeperTitle: '猫猫看家',
      keeperBody: '隧道、密钥和这张票根交给 tailcat 看管；这只猫只负责把地址安全地交到你手上。',
      keeperCredit: '形象图 · gpt-image-2.6',

      installTitle: '安装 tailcat',
      installBody: '受管安装器会下载官方二进制并校验 SHA-256，只写入插件自己的数据目录，不碰系统 tailcat。',
      installDetected: '已检测到 tailcat',
      installDetectedBody: '版本 {version}，来自 {path}',
      installOutdated: 'v{version} 低于最低版本 v0.8.0',
      installChecking: '正在检测 tailcat…',
      installUnsupported: '当前平台暂不支持受管安装：{platform}/{arch}',
      installFailed: '安装失败',
      installButton: '安装受管版本',
      installReinstall: '重新安装',
      installBusy: '正在安装…',
      installManual: '手动安装说明',
      installProgress: '{percent}%（{received} / {total}）',
      installProgressUnknown: '已下载 {received}',
      installPhaseDownload: '正在下载…',
      installPhaseChecksums: '正在读取校验值…',
      installPhaseVerify: '正在校验…',
      installPhaseExtract: '正在解压…',
      installPhaseInstall: '正在写入…',
      installPhaseHomebrew: '正在通过 Homebrew 安装…',
      installMethodBrew: 'macOS 会通过 Homebrew 安装：{command}',
      installMethodDownload: '将下载 {asset} 并校验 SHA-256。',
      installConfigOverride: 'binaryPath 已设置为 {path}，受管安装不会生效。',
      installManagedNote: '受管文件：{path}',
      installRecheck: '重新检测',
      installMissingTitle: '没有找到 tailcat',
      installMissingBody: '可以直接安装受管版本，也可以自己装一份再改 profile 里的 binaryPath。',
      installGo: '去安装',

      doorErrorTitle: '本机接入点未就绪',
      lastErrorTitle: 'tailcat 最后一条错误',

      settingsIntro: '带琥珀点的字段由面板覆盖，其余跟随 profile 配置。每个分区单独保存。',
      overrideHint: '由面板覆盖；其余字段跟随 profile 配置',
      drawerTunnel: '隧道与身份',
      drawerRelay: '中继',
      drawerAddress: '地址与区域',
      drawerAccess: '访问与凭据',
      drawerAutomation: '自动化与界面',
      summaryTunnelStable: '保存密钥 {keyName}，虚拟端口 {port}',
      summaryTunnelEphemeral: '临时地址，虚拟端口 {port}',
      summaryExtra: '，{count} 条额外端口',
      summaryRelayOfficial: '官方中继',
      summaryRelayCustom: '自定义 DERP map',
      summaryShortAddress: '短地址',
      summaryFullAddress: '完整地址',
      summaryRegionAuto: '自动选择区域',
      summaryRegionValue: '区域 {value}',
      summaryAccessDevices: '{count} 台设备',
      summaryAccessOpen: '不限制客户端',
      summaryPskOn: 'PSK 开启',
      summaryPskOff: 'PSK 关闭',
      summaryPqOn: '后量子握手开启',
      summaryPqOff: '经典加密',
      summaryAutoStart: '随 Host 自动启动',
      summaryManualStart: '手动启动',
      summaryAutoRestart: '崩溃后重启',
      summaryNoRestart: '不自动重启',

      fieldAddressMode: '地址模式',
      fieldAddressModeHint: '稳定地址保存在本机，重启后不变；临时地址每次启动都会换。',
      modeStable: '稳定地址',
      modeEphemeral: '临时地址',
      fieldKeyName: '密钥名',
      fieldKeyNameHint: '只用来保存密钥。改名会让 tailcat 生成并使用另一把密钥。',
      fieldVirtualPort: 'Harness 虚拟端口',
      fieldVirtualPortHint: '客户端访问的端口，由 profile 固定；这里只读。',
      fieldExtraTargets: '额外端口映射',
      fieldExtraTargetsHint: '每条是「虚拟端口:目标」，例如 8080:localhost:8080 或 8022:unix:/run/app.sock。',
      extraWarning: '这些端口走同一条隧道，目标只允许本机地址。不要指向 DSH 的 Web 端口，否则会绕过本插件的接入点。',
      extraEmpty: '还没有额外端口。',
      extraVirtual: '虚拟端口',
      extraTarget: '目标',
      extraRemove: '删除这条映射',
      extraAdd: '添加一条',
      extraPortConflict: '虚拟端口重复，或占用了 Harness 的端口。',
      extraIncomplete: '每条映射都要填虚拟端口和目标。',

      relayLabel: '自定义 DERP map URL',
      relayPlaceholder: 'https://…/derpmap.json',
      relaySave: '保存并应用',
      relayReset: '撤销修改',
      relayHint: '留空使用 tailcat 官方中继。保存会重启隧道，但不会更换地址。',
      relaySourceConfig: '当前值来自 profile 配置；在面板留空会继续使用配置值。',
      relayInsecure: '这个 URL 使用 HTTP，map 内容可能被篡改；请只在可信网络中使用。',
      relayClientLabel: '客户端需要同一个 map',
      relayClientHint: '自定义 map 下，客户端还要设置这个环境变量，或传 --derpmap-url。',
      relayOfficial: '官方中继',

      fieldFullAddress: '地址格式',
      fieldFullAddressHint: '完整地址会把中继信息写进配对内容，客户端不再需要额外 map；短地址更短。',
      formatShort: '短地址',
      formatFull: '完整地址',
      fieldRegionMode: '区域选择',
      fieldRegionModeHint: '区域只在生成密钥时读取；改完要更换地址才会生效。',
      regionAuto: '自动选择',
      regionExplicit: '指定区域 ID',
      regionHosts: '从 hosts 文件读取',
      fieldRegionValue: '区域值',
      regionPlaceholder: '区域 ID 或名称',
      regionHostsPlaceholder: '例如 hkg',
      rotateTitle: '更换地址',

      devicesTitle: '设备白名单',
      devicesHint: '每行一个 nodekey 或设备公钥。留空表示允许任何持有地址的客户端。',
      devicesSave: '保存白名单',
      devicesReset: '撤销修改',
      devicesEnforced: '白名单已启用：{count} 台设备',
      devicesOff: '未启用白名单：任何拿到地址的客户端都能连接。',

      credentialsTitle: '加密与日志',
      fieldPsk: 'PSK 预共享密钥',
      fieldPskHint: '地址公开后，PSK 能挡住没有密钥的客户端；客户端需要配套的密钥文件。',
      fieldHybrid: '混合后量子握手',
      fieldHybridHint: '开启 ML-KEM-768 混合握手；旧客户端将无法连接。需要同时开启 PSK。',
      hybridNeedsPsk: '先开启 PSK，才能开启混合后量子握手。',
      fieldLogAccess: '记录访问',
      fieldLogAccessHint: '在诊断里保留最近的连接与拒绝记录。',
      fieldVerbose: '详细日志',
      fieldVerboseHint: '让 tailcat 输出更详细的调试日志。',

      automationTitle: '自动化',
      fieldAutoStart: '随 Host 启动',
      fieldAutoStartHint: '插件加载时自动开启隧道。',
      fieldRestartEnabled: '崩溃后自动重启',
      fieldRestartEnabledHint: 'tailcat 意外退出时按退避策略重启。',
      fieldMaxAttempts: '最大重启次数',
      fieldMaxAttemptsHint: '连续失败超过这个次数就停止重试；0 表示不限制。',
      fieldBaseDelay: '首次重启延迟',
      fieldBaseDelayHint: '单位毫秒；之后每次翻倍。',
      fieldMaxDelay: '最大重启延迟',
      fieldMaxDelayHint: '单位毫秒；退避不会超过这个值。',
      automationNote: '这些设置保存在本机，保存后不需要重启 tailcat。',
      fieldSidebar: '在侧边栏显示入口',
      fieldSidebarHint: '关闭后只保留「设置 → 远程访问」，刷新页面后生效。',

      save: '保存',
      saving: '保存中…',
      reset: '撤销',
      unsaved: '有未保存的修改',
      saveRestartHint: '保存后会重启隧道',
      saveAddressHint: '保存后会重启隧道并更换地址',
      saveDevicesHint: '保存后会重启隧道以应用白名单',
      saveImmediateHint: '保存后立即生效，不会重启隧道',
      saveRegionHint: '保存后会在下一次更换地址时生效',
      saveMapHint: '保存并应用会重启隧道，但不会更换地址',

      diagFacts: '运行事实',
      diagProgram: 'tailcat 程序',
      diagRecent: '最近连接',
      diagLogs: '日志',
      diagWarnings: '警告',
      diagSurface: '运行环境',
      diagPhase: '隧道状态',
      diagAddressMode: '地址模式',
      diagKeyName: '密钥名',
      diagVersion: 'tailcat 版本',
      diagBinary: '可执行文件',
      diagBinarySource: '程序来源',
      diagRegion: '中继区域',
      diagDerpMap: '中继 map',
      diagFormat: '地址格式',
      diagExtraTargets: '额外端口',
      diagRestarts: '重启次数',
      diagDoor: '本机接入点',
      diagTarget: '转发目标',
      diagLastError: '最后错误',
      diagPreferences: '偏好文件',
      diagDevicesFile: '白名单文件',
      sourcePath: 'PATH',
      sourceConfig: 'profile 配置',
      sourceManaged: '受管安装',
      sourceUnavailable: '不可用',
      modeSocket: 'Unix socket',
      modeTcp: 'TCP',
      diagNone: '无',
      recentPeer: '对端',
      recentPort: '端口',
      recentVia: '路径',
      recentDuration: '时长',
      recentTime: '时间',
      recentEmpty: '还没有连接记录。',
      logsHint: '--log 记录会在这里显示；地址与密钥已脱敏。',
      logsEmpty: '还没有日志。',
      footerNote: '地址即凭据，只分享给可信设备。',
    };

    const en = {
      nav: 'Remote access',
      title: 'Remote access',
      subtitle: 'Bring this Harness onto any network with tailcat. No public port, no inbound firewall change.',
      surfaceDesktop: 'Desktop',
      surfaceHint: 'Closing the desktop window keeps remote access alive; the app stays in the system tray, and quitting from the tray stops the tunnel.',
      surfaceWeb: 'Web',
      roomsLabel: 'Remote access pages',
      roomOverview: 'Overview',
      roomSettings: 'Settings',
      roomDiagnostics: 'Diagnostics',

      refresh: 'Refresh',
      retry: 'Retry',
      loading: 'Reading remote access state…',
      unavailableTitle: 'Remote access state is unavailable',
      unavailableBody: 'The plugin service did not answer. Retry shortly, or check the Host log for tailcat-remote errors.',
      unknown: 'Unknown',
      never: 'Never',
      none: 'None',
      close: 'Close',

      statusOnline: 'Online',
      statusStarting: 'Starting',
      statusRestarting: 'Waiting to restart',
      statusStopping: 'Stopping',
      statusStopped: 'Stopped',
      statusError: 'Error',
      statusUnknown: 'Unknown',
      factViaRegion: 'Via the {name} {id} relay',
      factUptime: 'up for {duration}',
      factWaiting: 'tailcat is bringing the tunnel up',
      factStopped: 'The tunnel is stopped, so clients cannot connect',
      factError: 'tailcat failed to start; see Diagnostics',
      factOnline: 'The tunnel is online',
      uptimeSeconds: '{n}s',
      uptimeMinutes: '{n} min',
      uptimeHours: '{h}h {m}m',
      uptimeDays: '{d}d {h}h',

      start: 'Start',
      stop: 'Stop',
      restart: 'Restart',
      rotate: 'New address',
      rotateArm: 'Confirm new address',
      cancel: 'Cancel',
      rotateHint: 'Generates a new tailcat key and restarts the tunnel; the old address stops working immediately.',
      rotateEphemeralHint: 'An ephemeral address changes on every start; switch to a stable address to pin a region.',
      rotateCaveat: 'Rotating the address does not reset the door capability; browsers that already hold it keep it until the Host or plugin reloads. DSH device management does not see these browsers, and there is no per-browser sign-out.',
      busyStart: 'Starting…',
      busyStop: 'Stopping…',
      busyRestart: 'Restarting…',
      busyRotate: 'Changing address…',
      busySettings: 'Saving…',
      busyDevices: 'Saving allow-list…',
      busyRelay: 'Applying DERP map…',
      busyInstall: 'Installing…',

      noticeStarted: 'Tunnel started',
      noticeStopped: 'Tunnel stopped',
      noticeRestarted: 'Tunnel restarted',
      noticeRotated: 'Address changed; the old one no longer works',
      noticeSettingsSaved: 'Settings saved',
      noticeDevicesSaved: 'Allow-list saved',
      noticeRelaySaved: 'DERP map saved; the address did not change',
      noticeInstalled: 'tailcat installed',
      noticeSidebarOn: 'Sidebar entry enabled; refresh the page to apply',
      noticeSidebarOff: 'Sidebar entry disabled; refresh the page to apply',

      ticketKicker: 'Pairing ticket',
      ticketSealWord: 'TAILCAT',
      ticketEmpty: 'The ticket appears once the tunnel is online',
      ticketWaiting: 'Waiting for tailcat to assign an address…',
      addressLabel: 'tailcat address',
      showAddress: 'Show address',
      hideAddress: 'Hide address',
      copy: 'Copy',
      copied: 'Copied',
      copyFailed: 'Copy failed; select the text manually',
      commandLabel: 'Manual forward',
      localLabel: 'Local address',
      openLocal: 'Open',
      qrAlt: 'Pairing QR code',
      qrUnavailable: 'Could not render the QR code; copy the address instead.',
      qrHint: 'Easy DSH opens the tunnel itself; without it, use the manual forward below.',
      qrCustomMapHint: 'The QR code only carries the address; the client also needs the same DERP map.',
      qrToggleShow: 'Show QR code',
      qrToggleHide: 'Hide QR code',
      qrEasyDsh: 'Scan with Easy DSH',
      manualHint: 'Manual connection: run tailcat forward on the client, then open the local address in a browser.',
      addressHiddenHint: 'The address is masked; Copy always copies the full value.',
      addressCredentialHint:
        'The address is the credential: anyone with it and a mapped port can open this Harness. Do not publish it or leave it in screenshots.',
      ticketEphemeral: 'Ephemeral address: it changes on restart, so clients must pair again.',
      ticketClientMap: 'The client also needs',
      ticketPort: 'Forward port {port}',
      wireLocal: 'Local Harness',
      wireClient: 'Client',

      pqTitle: 'Post-quantum encryption is not enabled',
      pqBody:
        'tailcat has the hybrid post-quantum handshake (ML-KEM-768) turned off. With it on, recorded traffic stays protected even if the address leaks. Older clients will not be able to connect.',
      pqAction: 'Turn it on',
      pqOnChip: 'Post-quantum handshake',
      pqOnInline: 'Post-quantum handshake is on (ML-KEM-768)',

      stepTitle: 'Connect to this Harness',
      step1Title: 'Install Easy DSH',
      step1Body: 'Installers exist for Android, iOS, macOS and Windows; it is a community client.',
      step1Link: 'Download Easy DSH',
      step2Title: 'Scan or paste the address',
      step2Body: 'In Easy DSH choose Plugin connection, scan the QR code, or paste the tc address; it opens the tunnel on its own.',
      step2Whitelist: 'The allow-list is on: add this device key first, or the connection is refused.',
      step3Title: 'Open the Harness',
      step3Body: 'Open it once latency settles. Without Easy DSH, use the manual forward on the ticket.',

      keeperTitle: 'Cat on watch',
      keeperBody: 'tailcat keeps the tunnel, the keys and this ticket; this cat only makes sure the address reaches you safely.',
      keeperCredit: 'Artwork · gpt-image-2.6',

      installTitle: 'Install tailcat',
      installBody:
        'The managed installer downloads the official binary, verifies its SHA-256, and writes only inside the plugin data directory.',
      installDetected: 'tailcat detected',
      installDetectedBody: 'Version {version} at {path}',
      installOutdated: 'v{version} is older than the required v0.8.0',
      installChecking: 'Checking for tailcat…',
      installUnsupported: 'Managed install is unavailable on {platform}/{arch}',
      installFailed: 'Install failed',
      installButton: 'Install managed build',
      installReinstall: 'Reinstall',
      installBusy: 'Installing…',
      installManual: 'Manual install',
      installProgress: '{percent}% ({received} / {total})',
      installProgressUnknown: '{received} downloaded',
      installPhaseDownload: 'Downloading…',
      installPhaseChecksums: 'Reading checksums…',
      installPhaseVerify: 'Verifying…',
      installPhaseExtract: 'Extracting…',
      installPhaseInstall: 'Writing files…',
      installPhaseHomebrew: 'Installing with Homebrew…',
      installMethodBrew: 'macOS installs through Homebrew: {command}',
      installMethodDownload: 'Downloads {asset} and verifies its SHA-256.',
      installConfigOverride: 'binaryPath is set to {path}, so the managed install is not used.',
      installManagedNote: 'Managed file: {path}',
      installRecheck: 'Check again',
      installMissingTitle: 'tailcat was not found',
      installMissingBody: 'Install the managed build, or install tailcat yourself and point binaryPath at it.',
      installGo: 'Install it',

      doorErrorTitle: 'The local entry point is not ready',
      lastErrorTitle: 'Last tailcat error',

      settingsIntro: 'Fields with an amber dot are overridden by this panel; the rest follow the profile. Each section saves on its own.',
      overrideHint: 'Overridden by this panel; other fields follow the profile',
      drawerTunnel: 'Tunnel and identity',
      drawerRelay: 'Relay',
      drawerAddress: 'Address and region',
      drawerAccess: 'Access and credentials',
      drawerAutomation: 'Automation and interface',
      summaryTunnelStable: 'Saved key {keyName}, virtual port {port}',
      summaryTunnelEphemeral: 'Ephemeral address, virtual port {port}',
      summaryExtra: ', {count} extra ports',
      summaryRelayOfficial: 'Official relay',
      summaryRelayCustom: 'Custom DERP map',
      summaryShortAddress: 'Short address',
      summaryFullAddress: 'Full address',
      summaryRegionAuto: 'Automatic region',
      summaryRegionValue: 'Region {value}',
      summaryAccessDevices: '{count} devices',
      summaryAccessOpen: 'No client restriction',
      summaryPskOn: 'PSK on',
      summaryPskOff: 'PSK off',
      summaryPqOn: 'Post-quantum on',
      summaryPqOff: 'Classical encryption',
      summaryAutoStart: 'Starts with the Host',
      summaryManualStart: 'Manual start',
      summaryAutoRestart: 'Restarts after a crash',
      summaryNoRestart: 'No automatic restart',

      fieldAddressMode: 'Address mode',
      fieldAddressModeHint: 'A stable address is saved on this machine; an ephemeral one changes on every start.',
      modeStable: 'Stable',
      modeEphemeral: 'Ephemeral',
      fieldKeyName: 'Key name',
      fieldKeyNameHint: 'Only names the saved key. Renaming makes tailcat create and use a different key.',
      fieldVirtualPort: 'Harness virtual port',
      fieldVirtualPortHint: 'The port clients use. It comes from the profile and is read-only here.',
      fieldExtraTargets: 'Extra port mappings',
      fieldExtraTargetsHint: 'Each row is “virtual:target”, for example 8080:localhost:8080 or 8022:unix:/run/app.sock.',
      extraWarning: 'These ports share the tunnel and targets must be local. Do not point one at the DSH web port, or it bypasses this entry point.',
      extraEmpty: 'No extra ports yet.',
      extraVirtual: 'Virtual port',
      extraTarget: 'Target',
      extraRemove: 'Remove this mapping',
      extraAdd: 'Add a mapping',
      extraPortConflict: 'A virtual port is duplicated or uses the Harness port.',
      extraIncomplete: 'Each mapping needs both a virtual port and a target.',

      relayLabel: 'Custom DERP map URL',
      relayPlaceholder: 'https://…/derpmap.json',
      relaySave: 'Save and apply',
      relayReset: 'Undo changes',
      relayHint: 'Leave empty for the official tailcat relay. Saving restarts the tunnel but keeps the current address.',
      relaySourceConfig: 'The current value comes from the profile; leaving this empty keeps using it.',
      relayInsecure: 'This URL uses HTTP, so the map can be tampered with. Use it only on a trusted network.',
      relayClientLabel: 'The client needs the same map',
      relayClientHint: 'With a custom map the client also needs this environment variable, or --derpmap-url.',
      relayOfficial: 'Official relay',

      fieldFullAddress: 'Address format',
      fieldFullAddressHint: 'A full address embeds relay hints so clients do not need a custom map; a short address is shorter.',
      formatShort: 'Short address',
      formatFull: 'Full address',
      fieldRegionMode: 'Region',
      fieldRegionModeHint: 'The region is read only when a key is generated; change the address to apply it.',
      regionAuto: 'Choose automatically',
      regionExplicit: 'Pin a region ID',
      regionHosts: 'Read from the hosts file',
      fieldRegionValue: 'Region value',
      regionPlaceholder: 'Region ID or name',
      regionHostsPlaceholder: 'for example hkg',
      rotateTitle: 'New address',

      devicesTitle: 'Device allow-list',
      devicesHint: 'One nodekey or device public key per line. Leave empty to allow any client that has the address.',
      devicesSave: 'Save allow-list',
      devicesReset: 'Undo changes',
      devicesEnforced: 'Allow-list on: {count} devices',
      devicesOff: 'Allow-list off: any client with the address can connect.',

      credentialsTitle: 'Encryption and logs',
      fieldPsk: 'PSK pre-shared key',
      fieldPskHint: 'Once the address is public, the PSK keeps out clients without the key; the client needs the matching key file.',
      fieldHybrid: 'Hybrid post-quantum handshake',
      fieldHybridHint: 'Enables the ML-KEM-768 hybrid handshake; older clients will not connect. PSK must stay on.',
      hybridNeedsPsk: 'Turn on PSK before enabling the hybrid post-quantum handshake.',
      fieldLogAccess: 'Record access',
      fieldLogAccessHint: 'Keep recent connections and refusals in Diagnostics.',
      fieldVerbose: 'Verbose log',
      fieldVerboseHint: 'Let tailcat write more detailed debug output.',

      automationTitle: 'Automation',
      fieldAutoStart: 'Start with the Host',
      fieldAutoStartHint: 'Start the tunnel when the plugin loads.',
      fieldRestartEnabled: 'Restart after a crash',
      fieldRestartEnabledHint: 'Restart with backoff when tailcat exits unexpectedly.',
      fieldMaxAttempts: 'Maximum restart attempts',
      fieldMaxAttemptsHint: 'Stop retrying after this many failures; 0 means no limit.',
      fieldBaseDelay: 'First restart delay',
      fieldBaseDelayHint: 'Milliseconds; doubles on each later attempt.',
      fieldMaxDelay: 'Maximum restart delay',
      fieldMaxDelayHint: 'Milliseconds; backoff never goes above this.',
      automationNote: 'These settings are stored locally and do not restart tailcat.',
      fieldSidebar: 'Show a sidebar entry',
      fieldSidebarHint: 'When off, only Settings → Remote access remains. Refresh the page to apply.',

      save: 'Save',
      saving: 'Saving…',
      reset: 'Undo',
      unsaved: 'Unsaved changes',
      saveRestartHint: 'Saving will restart the tunnel',
      saveAddressHint: 'Saving will restart the tunnel and change the address',
      saveDevicesHint: 'Saving will restart the tunnel to apply the allow-list',
      saveImmediateHint: 'Takes effect immediately; the tunnel is not restarted',
      saveRegionHint: 'Applies the next time you change the address',
      saveMapHint: 'Saving applies the map and restarts the tunnel, but keeps the address',

      diagFacts: 'Runtime facts',
      diagProgram: 'tailcat program',
      diagRecent: 'Recent connections',
      diagLogs: 'Logs',
      diagWarnings: 'Warnings',
      diagSurface: 'Runtime',
      diagPhase: 'Tunnel state',
      diagAddressMode: 'Address mode',
      diagKeyName: 'Key name',
      diagVersion: 'tailcat version',
      diagBinary: 'Executable',
      diagBinarySource: 'Program source',
      diagRegion: 'Relay region',
      diagDerpMap: 'Relay map',
      diagFormat: 'Address format',
      diagExtraTargets: 'Extra ports',
      diagRestarts: 'Restarts',
      diagDoor: 'Local entry point',
      diagTarget: 'Forward target',
      diagLastError: 'Last error',
      diagPreferences: 'Preferences file',
      diagDevicesFile: 'Allow-list file',
      sourcePath: 'PATH',
      sourceConfig: 'Profile config',
      sourceManaged: 'Managed install',
      sourceUnavailable: 'Unavailable',
      modeSocket: 'Unix socket',
      modeTcp: 'TCP',
      diagNone: 'None',
      recentPeer: 'Peer',
      recentPort: 'Port',
      recentVia: 'Path',
      recentDuration: 'Duration',
      recentTime: 'Time',
      recentEmpty: 'No connections yet.',
      logsHint: 'The --log output appears here; addresses and keys are redacted.',
      logsEmpty: 'No log lines yet.',
      footerNote: 'The address is the credential. Share it only with trusted devices.',
    };

    /* STYLE and components follow in the assembled file. */
    const STYLE = `
      .tcr-section {
        --tcr-ink: var(--dsw-alias-label-primary, #15181f);
        --tcr-muted: var(--dsw-alias-label-tertiary, #6b7280);
        --tcr-faint: var(--dsw-alias-label-secondary, #4b5563);
        --tcr-paper: var(--dsw-alias-bg-base, #ffffff);
        --tcr-card: var(--dsw-alias-bg-layer-1, #ffffff);
        --tcr-surface-soft: color-mix(in srgb, var(--tcr-paper) 45%, var(--tcr-card));
        --tcr-paper-dot: rgba(21, 24, 31, 0.04);
        --tcr-line: var(--dsw-alias-border-l3, rgba(21, 24, 31, 0.12));
        --tcr-line-soft: var(--dsw-alias-border-l2, rgba(21, 24, 31, 0.07));
        --tcr-hover: var(--dsw-alias-interactive-bg-hover, rgba(21, 24, 31, 0.05));
        --tcr-accent: #a9641a;
        --tcr-accent-fill: #e8a23d;
        --tcr-accent-wash: color-mix(in srgb, #e8a23d 13%, transparent);
        --tcr-ribbon: #c9788f;
        --tcr-ribbon-deep: #8d4256;
        --tcr-ribbon-soft: #e7b2c0;
        --tcr-pq: #5b3fa8;
        --tcr-pq-wash: color-mix(in srgb, #6a4bc4 10%, transparent);
        --tcr-ok: var(--dsw-alias-state-success-primary, #17864a);
        --tcr-warn: var(--dsw-alias-state-warn-primary, #a96f14);
        --tcr-err: var(--dsw-alias-state-error-primary, #b3362a);
        --tcr-ticket-bg: #14171e;
        --tcr-ticket-top: #181c26;
        --tcr-ticket-ink: #f4efe6;
        --tcr-ticket-muted: rgba(244, 239, 230, 0.64);
        --tcr-ticket-line: rgba(244, 239, 230, 0.28);
        --tcr-r: var(--dsw-radius-lg, 16px);
        --tcr-r-ctl: 10px;
        --tcr-display: 'Iowan Old Style', 'Palatino Linotype', Palatino, 'Songti SC', 'Noto Serif CJK SC',
          'Noto Serif SC', 'SimSun', Georgia, serif;
        --tcr-body: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC',
          'Hiragino Sans GB', 'Microsoft YaHei', sans-serif);
        --tcr-mono: var(--ds-font-family-code, 'SF Mono', 'JetBrains Mono', 'Fira Code', Consolas, monospace);
        container-type: inline-size;
        display: flex;
        flex-direction: column;
        gap: 18px;
        min-width: 0;
        color: var(--tcr-ink);
        font-family: var(--tcr-body);
        font-size: 13px;
        line-height: 1.65;
        -webkit-font-smoothing: antialiased;
      }
      body[data-ds-dark-theme] .tcr-section {
        --tcr-paper-dot: rgba(237, 239, 243, 0.042);
        --tcr-accent: #f0b45c;
        --tcr-accent-fill: #f2b45c;
        --tcr-accent-wash: color-mix(in srgb, #f2b45c 16%, transparent);
        --tcr-ribbon: #e3a5b4;
        --tcr-ribbon-deep: #b76f82;
        --tcr-ribbon-soft: #f2c7d1;
        --tcr-pq: #b7a0ff;
        --tcr-pq-wash: color-mix(in srgb, #b7a0ff 14%, transparent);
        --tcr-ticket-bg: #1b2029;
        --tcr-ticket-top: #202632;
      }
      .tcr-section *,
      .tcr-section *::before,
      .tcr-section *::after { box-sizing: border-box; }
      .tcr-section h2, .tcr-section h3, .tcr-section h4, .tcr-section p, .tcr-section dl, .tcr-section dd {
        margin: 0;
      }
      .tcr-section button { font-family: inherit; }
      .tcr-section a { color: inherit; }

      .tcr-page {
        height: 100%;
        overflow-y: auto;
        overscroll-behavior: contain;
        padding: 30px clamp(16px, 3vw, 36px) 44px;
        background-color: var(--dsw-alias-bg-base, #fff);
        background-image:
          radial-gradient(circle at 1px 1px, rgba(21, 24, 31, 0.036) 1px, transparent 0),
          radial-gradient(100% 60% at 50% -10%, rgba(232, 162, 61, 0.07) 0%, transparent 62%);
        background-size: 22px 22px, 100% 100%;
        background-repeat: repeat, no-repeat;
      }
      body[data-ds-dark-theme] .tcr-page {
        background-image:
          radial-gradient(circle at 1px 1px, rgba(237, 239, 243, 0.038) 1px, transparent 0),
          radial-gradient(100% 55% at 50% -10%, rgba(242, 180, 92, 0.075) 0%, transparent 58%);
      }
      .tcr-page-inner { max-width: 960px; margin: 0 auto; }

      .tcr-head { display: flex; flex-direction: column; gap: 7px; min-width: 0; }
      .tcr-brand { display: flex; align-items: center; gap: 11px; min-width: 0; }
      .tcr-mark {
        display: inline-flex;
        width: 40px;
        height: 40px;
        flex: 0 0 auto;
        padding: 2px;
        border: 1px solid color-mix(in srgb, var(--tcr-accent) 28%, var(--tcr-line));
        border-radius: 12px;
        background: linear-gradient(
          135deg,
          var(--tcr-accent-wash),
          color-mix(in srgb, var(--tcr-ribbon) 14%, var(--tcr-card))
        );
      }
      .tcr-brand-img { display: block; width: 100%; height: 100%; border-radius: 9px; object-fit: cover; }
      .tcr-title {
        margin: 0;
        font-family: var(--tcr-display);
        font-size: 24px;
        line-height: 1.15;
        font-weight: 600;
        letter-spacing: -0.01em;
        color: var(--tcr-ink);
        text-wrap: balance;
      }
      .tcr-head-right {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        margin-left: auto;
        flex: 0 0 auto;
      }
      .tcr-head-ornament {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        color: var(--tcr-faint);
        opacity: 0.7;
      }
      .tcr-head-ornament .tcr-night-star { color: var(--tcr-accent); opacity: 0.82; }
      .tcr-surface {
        flex: 0 0 auto;
        padding: 2px 9px;
        border: 1px solid color-mix(in srgb, var(--tcr-accent) 26%, var(--tcr-line));
        border-radius: 999px;
        background: var(--tcr-accent-wash);
        font-size: 11px;
        font-weight: 500;
        line-height: 1.6;
        color: var(--tcr-accent);
        white-space: nowrap;
      }
      .tcr-subtitle { max-width: 64ch; font-size: 13px; line-height: 1.65; color: var(--tcr-muted); }

      .tcr-nav {
        position: relative;
        display: flex;
        gap: 28px;
        border-bottom: 1px solid var(--tcr-line);
        margin-top: 2px;
      }
      .tcr-tab {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        margin-bottom: -1px;
        padding: 10px 4px 9px;
        border: 0;
        border-bottom: 2px solid transparent;
        background: none;
        color: var(--tcr-muted);
        font-size: 13px;
        line-height: 1.3;
        cursor: pointer;
        transition: color 0.12s ease, border-color 0.12s ease;
      }
      .tcr-tab:hover { color: var(--tcr-ink); }
      .tcr-tab[aria-selected='true'] { color: var(--tcr-ink); font-weight: 600; border-bottom-color: var(--tcr-accent-fill); }
      .tcr-tab-dot {
        width: 7px;
        height: 7px;
        flex: 0 0 auto;
        border-radius: 50%;
        border: 1.5px solid var(--tcr-line);
        background: transparent;
        transition: background 0.12s ease, border-color 0.12s ease, box-shadow 0.12s ease;
      }
      .tcr-tab[aria-selected='true'] .tcr-tab-dot {
        border-color: var(--tcr-accent-fill);
        background: var(--tcr-accent-fill);
        box-shadow: 0 0 0 3px var(--tcr-accent-wash);
      }
      .tcr-tab-icon { display: inline-flex; flex: 0 0 auto; color: var(--tcr-faint); transition: color 0.12s ease; }
      .tcr-tab[aria-selected='true'] .tcr-tab-icon { color: var(--tcr-accent); }
      .tcr-tab:focus-visible, .tcr-drawer-head:focus-visible { outline: 2px solid var(--tcr-accent); outline-offset: 2px; }

      .tcr-room { display: flex; flex-direction: column; gap: 18px; min-width: 0; }
      .tcr-room[hidden] { display: none; }

      .tcr-notice {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        padding: 10px 12px;
        border: 1px solid var(--tcr-line);
        border-left-width: 3px;
        border-radius: 10px;
        background: var(--tcr-card);
        font-size: 12.5px;
        line-height: 1.55;
      }
      .tcr-notice[data-kind='ok'] {
        border-color: color-mix(in srgb, var(--tcr-ok) 32%, var(--tcr-line));
        border-left-color: var(--tcr-ok);
        background: color-mix(in srgb, var(--tcr-ok) 8%, var(--tcr-card));
      }
      .tcr-notice[data-kind='error'] {
        border-color: color-mix(in srgb, var(--tcr-err) 34%, var(--tcr-line));
        border-left-color: var(--tcr-err);
        background: color-mix(in srgb, var(--tcr-err) 8%, var(--tcr-card));
      }
      .tcr-notice-text { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
      .tcr-notice-close {
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 22px;
        height: 22px;
        flex: 0 0 auto;
        padding: 0;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: var(--tcr-muted);
        cursor: pointer;
      }
      .tcr-notice-close:hover { background: var(--tcr-hover); color: var(--tcr-ink); }

      .tcr-hero { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
      .tcr-phaserow { display: flex; align-items: center; gap: 10px 16px; flex-wrap: wrap; min-width: 0; }
      .tcr-phase {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        font-family: var(--tcr-display);
        font-size: 29px;
        line-height: 1.15;
        font-weight: 600;
        letter-spacing: -0.015em;
        color: var(--tcr-ink);
      }
      .tcr-phase-dot {
        width: 9px;
        height: 9px;
        flex: 0 0 auto;
        border-radius: 50%;
        background: var(--tcr-muted);
        box-shadow: 0 0 0 4px color-mix(in srgb, var(--tcr-muted) 12%, transparent);
      }
      .tcr-hero[data-state='online'] .tcr-phase { color: var(--tcr-ok); }
      .tcr-hero[data-state='online'] .tcr-phase-dot {
        background: var(--tcr-ok);
        box-shadow: 0 0 0 6px color-mix(in srgb, var(--tcr-ok) 18%, transparent);
      }
      .tcr-hero[data-state='pending'] .tcr-phase { color: var(--tcr-warn); }
      .tcr-hero[data-state='pending'] .tcr-phase-dot {
        background: var(--tcr-warn);
        box-shadow: 0 0 0 5px color-mix(in srgb, var(--tcr-warn) 16%, transparent);
      }
      .tcr-hero[data-state='error'] .tcr-phase { color: var(--tcr-err); }
      .tcr-hero[data-state='error'] .tcr-phase-dot {
        background: var(--tcr-err);
        box-shadow: 0 0 0 5px color-mix(in srgb, var(--tcr-err) 16%, transparent);
      }
      .tcr-fact { min-width: 0; font-size: 12.5px; line-height: 1.55; color: var(--tcr-muted); }
      .tcr-pqchip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 22px;
        padding: 0 9px;
        border: 1px solid color-mix(in srgb, var(--tcr-pq) 28%, transparent);
        border-radius: 999px;
        background: var(--tcr-pq-wash);
        color: var(--tcr-pq);
        font-size: 11px;
        font-weight: 500;
        line-height: 1;
        white-space: nowrap;
      }
      .tcr-hero-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-left: auto; }
      .tcr-hero-hint { font-size: 11.5px; line-height: 1.55; color: var(--tcr-warn); }

      .tcr-wire-card {
        overflow: hidden;
        padding: 10px 14px 9px;
        border: 1px solid var(--tcr-line-soft);
        border-radius: 14px;
        background: color-mix(in srgb, var(--tcr-card) 82%, transparent);
      }
      .tcr-wire { display: flex; align-items: center; min-width: 0; height: 54px; --tcr-wire-color: var(--tcr-line); }
      .tcr-wire[data-state='online'] { --tcr-wire-color: var(--tcr-ok); }
      .tcr-wire[data-state='pending'] { --tcr-wire-color: var(--tcr-warn); }
      .tcr-wire[data-state='error'] { --tcr-wire-color: var(--tcr-err); }
      .tcr-wire-cat { display: block; width: 46px; height: 54px; flex: 0 0 auto; color: var(--tcr-ink); opacity: 0.76; }
      .tcr-wire[data-state='online'] .tcr-wire-cat { opacity: 0.92; }
      .tcr-wire-device { display: block; width: 36px; height: 54px; flex: 0 0 auto; color: var(--tcr-ink); opacity: 0.76; }
      .tcr-wire-led { color: var(--tcr-faint); }
      .tcr-wire[data-state='online'] .tcr-wire-led { color: var(--tcr-ok); }
      .tcr-wire[data-state='pending'] .tcr-wire-led { color: var(--tcr-warn); }
      .tcr-wire[data-state='idle'] .tcr-wire-led { opacity: 0.35; }
      .tcr-wire[data-state='error'] .tcr-wire-led { color: var(--tcr-err); }
      .tcr-wire-seg { position: relative; flex: 1 1 auto; min-width: 24px; height: 54px; overflow: hidden; animation: tcr-reveal 0.7s ease-out both; }
      .tcr-wire-seg svg.tcr-wire-svg { display: block; width: 100%; height: 54px; }
      .tcr-wire-glow {
        fill: none;
        stroke: var(--tcr-wire-color);
        stroke-width: 7;
        stroke-linecap: round;
        opacity: 0.14;
        vector-effect: non-scaling-stroke;
      }
      .tcr-wire-path {
        fill: none;
        stroke: var(--tcr-wire-color);
        stroke-width: 2;
        stroke-linecap: round;
        vector-effect: non-scaling-stroke;
        transition: stroke 0.2s ease;
      }
      .tcr-wire[data-state='idle'] .tcr-wire-path { stroke-dasharray: 2 7; }
      .tcr-wire[data-state='error'] .tcr-wire-path { stroke-dasharray: 3 6; }
      .tcr-wire[data-state='pending'] .tcr-wire-path { stroke-dasharray: 7 6; animation: tcr-march 1.05s linear infinite; }
      .tcr-wire-beacon {
        position: absolute;
        top: 32px;
        left: 50%;
        width: 48px;
        height: 22px;
        transform: translate(-50%, -50%);
        color: var(--tcr-wire-color);
        pointer-events: none;
      }
      .tcr-wire[data-state='idle'] .tcr-wire-beacon { color: var(--tcr-faint); }
      .tcr-wire-labels { display: flex; justify-content: space-between; gap: 12px; margin-top: 2px; padding: 0 2px; font-size: 11px; line-height: 1.4; color: var(--tcr-muted); }
      .tcr-wire-label-item { display: inline-flex; align-items: center; gap: 5px; }
      .tcr-wire-label-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--tcr-faint); opacity: 0.68; }
      .tcr-wire-card[data-state='online'] .tcr-wire-label-dot { background: var(--tcr-ok); opacity: 1; }
      .tcr-wire-card[data-state='pending'] .tcr-wire-label-dot { background: var(--tcr-warn); opacity: 1; }
      .tcr-wire-card[data-state='error'] .tcr-wire-label-dot { background: var(--tcr-err); opacity: 1; }

      .tcr-ticket {
        position: relative;
        overflow: hidden;
        display: grid;
        grid-template-columns: minmax(0, 1fr) 168px;
        min-width: 0;
        border: 1px solid rgba(232, 162, 61, 0.24);
        border-radius: 18px;
        background-color: var(--tcr-ticket-bg);
        background-image:
          radial-gradient(90% 130% at 8% 0%, rgba(232, 162, 61, 0.12), transparent 52%),
          radial-gradient(70% 100% at 96% 100%, rgba(201, 120, 143, 0.09), transparent 56%),
          radial-gradient(circle at 1px 1px, rgba(244, 239, 230, 0.045) 1px, transparent 0),
          linear-gradient(165deg, var(--tcr-ticket-top) 0%, var(--tcr-ticket-bg) 100%);
        background-size: 100% 100%, 100% 100%, 16px 16px, 100% 100%;
        color: var(--tcr-ticket-ink);
        box-shadow:
          inset 0 1px 0 rgba(255, 248, 232, 0.08),
          0 20px 44px -26px rgba(10, 12, 18, 0.56);
      }
      body[data-ds-dark-theme] .tcr-ticket {
        border-color: rgba(242, 180, 92, 0.36);
        box-shadow: inset 0 1px 0 rgba(255, 248, 232, 0.08);
      }
      .tcr-ticket-main { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: 20px 22px 18px; }
      .tcr-ticket-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
      .tcr-ticket-title-group { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
      .tcr-ticket-star { display: inline-flex; flex: 0 0 auto; color: var(--tcr-accent-fill); }
      .tcr-ticket-constellation { flex: 0 0 auto; color: var(--tcr-ticket-muted); opacity: 0.78; }
      .tcr-ticket-side {
        position: relative;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 18px 14px 16px;
        border-left: 1.5px dashed var(--tcr-ticket-line);
        background: linear-gradient(180deg, rgba(255, 255, 255, 0.025), rgba(0, 0, 0, 0.1));
      }
      .tcr-ticket.is-empty .tcr-ticket-side { opacity: 0.62; }
      .tcr-ticket-side-top { display: flex; flex-direction: column; align-items: center; gap: 10px; }
      .tcr-ticket-side-meta { display: flex; flex-direction: column; align-items: center; gap: 7px; }
      .tcr-ticket-side::before,
      .tcr-ticket-side::after {
        content: '';
        position: absolute;
        left: -7.5px;
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background: var(--tcr-paper);
      }
      .tcr-ticket-side::before { top: -7.5px; }
      .tcr-ticket-side::after { bottom: -7.5px; }
      .tcr-ticket-kicker { font-family: var(--tcr-display); font-size: 17px; line-height: 1.25; font-weight: 600; color: var(--tcr-ticket-ink); }
      .tcr-ticket-well {
        padding: 10px 12px;
        border: 1px solid rgba(244, 239, 230, 0.14);
        border-radius: 11px;
        background: rgba(244, 239, 230, 0.055);
      }
      .tcr-ticket-row { display: flex; align-items: center; gap: 8px 10px; flex-wrap: wrap; min-width: 0; }
      .tcr-ticket-address {
        flex: 1 1 200px;
        min-width: 0;
        font-family: var(--tcr-mono);
        font-size: 12.5px;
        line-height: 1.6;
        letter-spacing: 0.03em;
        word-break: break-all;
        user-select: all;
      }
      .tcr-ticket-tools { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
      .tcr-ticket-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        height: 26px;
        padding: 0 8px;
        border: 1px solid transparent;
        border-radius: 7px;
        background: transparent;
        color: var(--tcr-ticket-muted);
        font-family: var(--tcr-body);
        font-size: 11.5px;
        line-height: 1;
        cursor: pointer;
        white-space: nowrap;
        transition: color 0.12s ease, background 0.12s ease;
      }
      .tcr-ticket-btn:hover { color: var(--tcr-ticket-ink); background: rgba(244, 239, 230, 0.09); }
      .tcr-ticket-btn:focus-visible { outline: 2px solid var(--tcr-accent-fill); outline-offset: 1px; }
      .tcr-ticket-rule { height: 1px; margin-top: 2px; background: repeating-linear-gradient(90deg, var(--tcr-ticket-line) 0 4px, transparent 4px 9px); }
      .tcr-ticket-label { font-size: 11px; line-height: 1.3; color: var(--tcr-ticket-muted); }
      .tcr-ticket-code {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        padding: 7px 8px 7px 11px;
        border: 1px solid rgba(244, 239, 230, 0.1);
        border-radius: 9px;
        background: rgba(244, 239, 230, 0.065);
      }
      .tcr-ticket-cmd::before {
        content: '$';
        color: rgba(242, 180, 92, 0.72);
        font-family: var(--tcr-mono);
        font-size: 11.5px;
        user-select: none;
      }
      .tcr-ticket-code code {
        flex: 1 1 auto;
        min-width: 0;
        overflow-x: auto;
        font-family: var(--tcr-mono);
        font-size: 11.5px;
        line-height: 1.5;
        color: var(--tcr-ticket-ink);
        white-space: nowrap;
        scrollbar-width: none;
        user-select: all;
      }
      .tcr-ticket-code code::-webkit-scrollbar { display: none; }
      .tcr-ticket-note { font-size: 11px; line-height: 1.55; color: var(--tcr-ticket-muted); overflow-wrap: anywhere; }
      .tcr-ticket-note code { font-family: var(--tcr-mono); color: var(--tcr-ticket-ink); }
      .tcr-ticket-foot { font-size: 11.5px; line-height: 1.6; color: var(--tcr-muted); }
      .tcr-qr-toggle {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        min-height: 36px;
        padding: 8px 12px;
        border: 1px solid rgba(242, 180, 92, 0.42);
        border-radius: 10px;
        background: linear-gradient(90deg, rgba(242, 180, 92, 0.15), rgba(242, 180, 92, 0.06));
        color: #f4c374;
        font: inherit;
        font-size: 12.5px;
        font-weight: 600;
        line-height: 1;
        text-align: left;
        cursor: pointer;
        transition: background 0.12s ease, border-color 0.12s ease;
      }
      .tcr-qr-toggle:hover {
        background: linear-gradient(90deg, rgba(242, 180, 92, 0.22), rgba(242, 180, 92, 0.1));
        border-color: rgba(242, 180, 92, 0.64);
      }
      .tcr-qr-toggle:focus-visible { outline: 2px solid var(--tcr-accent-fill); outline-offset: 2px; }
      .tcr-qr-toggle svg:last-child { margin-left: auto; transition: transform 0.15s ease; }
      .tcr-qr-toggle[aria-expanded='true'] svg:last-child { transform: rotate(180deg); }
      .tcr-qr-toggle-text { letter-spacing: 0.01em; }
      .tcr-ticket-qr {
        display: flex;
        align-items: flex-start;
        gap: 14px;
        flex-wrap: wrap;
        align-self: flex-start;
        width: fit-content;
        max-width: 100%;
        padding: 12px;
        border: 1px dashed rgba(242, 180, 92, 0.36);
        border-radius: 12px;
        background: rgba(244, 239, 230, 0.045);
      }
      .tcr-qr-plate {
        width: 152px;
        height: 152px;
        flex: 0 0 auto;
        padding: 10px;
        border-radius: 10px;
        background: #ffffff;
        box-shadow: 0 4px 14px -6px rgba(0, 0, 0, 0.45);
      }
      .tcr-qr-plate svg { display: block; width: 100%; height: 100%; }
      .tcr-qr-copy { display: flex; flex-direction: column; gap: 6px; min-width: 0; max-width: 30ch; padding-top: 2px; }
      .tcr-qr-note { font-size: 11px; line-height: 1.55; color: var(--tcr-ticket-muted); overflow-wrap: anywhere; }
      .tcr-qr-note code { font-family: var(--tcr-mono); color: var(--tcr-ticket-ink); }
      .tcr-qr-caption { margin: 0; font-size: 12.5px; font-weight: 600; line-height: 1.4; color: var(--tcr-ticket-ink); }
      .tcr-ticket-empty { display: flex; flex-direction: column; gap: 7px; padding: 24px 22px; justify-content: center; }
      .tcr-ticket-empty-title { font-family: var(--tcr-display); font-size: 17px; line-height: 1.3; color: var(--tcr-ticket-ink); }
      .tcr-ticket-empty-body { font-size: 12px; line-height: 1.6; color: var(--tcr-ticket-muted); }
      .tcr-seal {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 64px;
        height: 64px;
        flex: 0 0 auto;
        transform: rotate(-6deg);
      }
      .tcr-seal-ring {
        position: absolute;
        inset: 0;
        border: 1px dashed rgba(242, 180, 92, 0.68);
        border-radius: 50%;
      }
      .tcr-seal-img {
        display: block;
        width: 50px;
        height: 50px;
        border: 1.5px solid var(--tcr-accent-fill);
        border-radius: 50%;
        box-shadow: 0 0 0 3px rgba(242, 180, 92, 0.14);
        object-fit: cover;
        object-position: 50% 45%;
      }
      .tcr-seal .tcr-bow { position: absolute; top: -6px; right: -6px; transform: rotate(10deg); }
      .tcr-bow, .tcr-pixel-cat { display: block; }
      .tcr-ticket-wordrow { display: inline-flex; align-items: center; gap: 6px; }
      .tcr-ticket-worddot { width: 3px; height: 3px; border-radius: 50%; background: rgba(242, 180, 92, 0.72); }
      .tcr-ticket-word {
        font-family: var(--tcr-display);
        font-size: 10.5px;
        line-height: 1;
        letter-spacing: 0.2em;
        color: var(--tcr-ticket-muted);
      }
      .tcr-ticket-number {
        padding: 2px 9px;
        border: 1px solid rgba(244, 239, 230, 0.18);
        border-radius: 999px;
        background: rgba(244, 239, 230, 0.06);
        font-family: var(--tcr-mono);
        font-size: 11px;
        line-height: 1.4;
        color: var(--tcr-ticket-ink);
      }
      .tcr-ticket-dots { display: inline-flex; margin-top: 2px; color: var(--tcr-ticket-muted); opacity: 0.65; }
      .tcr-barcode {
        width: 108px;
        height: 28px;
        margin-top: auto;
        flex: 0 0 auto;
        border-radius: 3px;
        opacity: 0.54;
        background: repeating-linear-gradient(
          90deg,
          var(--tcr-ticket-ink) 0 1.5px,
          transparent 1.5px 4px,
          var(--tcr-ticket-ink) 4px 6px,
          transparent 6px 8px,
          var(--tcr-ticket-ink) 8px 9px,
          transparent 9px 12px,
          var(--tcr-ticket-ink) 12px 14.5px,
          transparent 14.5px 17px
        );
      }
      .tcr-ticket-side .tcr-ticket-btn { width: 100%; border-color: rgba(244, 239, 230, 0.18); }
      .tcr-ticket-side .tcr-ticket-btn:hover { border-color: rgba(244, 239, 230, 0.3); }

      .tcr-pq {
        position: relative;
        overflow: hidden;
        display: flex;
        align-items: flex-start;
        gap: 12px;
        padding: 15px 16px;
        border: 1px solid color-mix(in srgb, var(--tcr-pq) 26%, var(--tcr-line));
        border-left: 3px solid var(--tcr-pq);
        border-radius: 14px;
        background: linear-gradient(
          135deg,
          var(--tcr-pq-wash),
          color-mix(in srgb, var(--tcr-card) 92%, transparent)
        );
      }
      .tcr-pq-watermark {
        position: absolute;
        top: -22px;
        right: -18px;
        color: var(--tcr-pq);
        opacity: 0.08;
        pointer-events: none;
      }
      .tcr-pq-icon {
        position: relative;
        display: flex;
        width: 34px;
        height: 34px;
        flex: 0 0 auto;
        align-items: center;
        justify-content: center;
        border: 1px solid color-mix(in srgb, var(--tcr-pq) 24%, transparent);
        border-radius: 10px;
        background: color-mix(in srgb, var(--tcr-pq) 10%, var(--tcr-card));
        color: var(--tcr-pq);
      }
      .tcr-pq-main { position: relative; display: flex; flex: 1 1 auto; flex-direction: column; gap: 4px; min-width: 0; }
      .tcr-pq-title { font-size: 14.5px; font-weight: 600; line-height: 1.45; color: var(--tcr-pq); }
      .tcr-pq-body { font-size: 12.5px; line-height: 1.62; color: var(--tcr-faint); }
      .tcr-pq-actions { display: flex; justify-content: flex-start; margin-top: 4px; }
      .tcr-btn.tcr-btn-pq {
        height: 30px;
        padding: 0 11px;
        border: 1px solid color-mix(in srgb, var(--tcr-pq) 36%, transparent);
        border-radius: 9px;
        background: color-mix(in srgb, var(--tcr-pq) 7%, var(--tcr-card));
        color: var(--tcr-pq);
        font-size: 12px;
        font-weight: 600;
      }
      .tcr-btn-pq:hover:not(:disabled) {
        border-color: color-mix(in srgb, var(--tcr-pq) 52%, transparent);
        background: color-mix(in srgb, var(--tcr-pq) 14%, var(--tcr-card));
      }

      .tcr-steps-head { display: flex; align-items: center; gap: 8px; }
      .tcr-steps-star { display: inline-flex; flex: 0 0 auto; color: var(--tcr-accent); }
      .tcr-steps-rule { flex: 1; height: 1px; background: linear-gradient(90deg, var(--tcr-line), transparent); }
      .tcr-steps { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
      .tcr-step {
        position: relative;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        gap: 6px;
        min-width: 0;
        padding: 15px 16px;
        border: 1px solid var(--tcr-line);
        border-radius: 14px;
        background: var(--tcr-card);
      }
      .tcr-step-index {
        position: absolute;
        top: 8px;
        right: 12px;
        color: var(--tcr-line);
        font-family: var(--tcr-display);
        font-size: 26px;
        font-weight: 600;
        line-height: 1;
        opacity: 0.72;
        pointer-events: none;
        user-select: none;
      }
      .tcr-step-num {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        margin-bottom: 2px;
        border: 1px solid color-mix(in srgb, var(--tcr-accent) 44%, var(--tcr-line));
        border-radius: 50%;
        background: var(--tcr-accent-wash);
        color: var(--tcr-accent);
        font-family: var(--tcr-display);
        font-size: 12px;
        font-weight: 600;
        line-height: 1;
      }
      .tcr-section-title { margin: 0; font-family: var(--tcr-display); font-size: 19px; line-height: 1.3; font-weight: 600; letter-spacing: -0.01em; color: var(--tcr-ink); }
      .tcr-step-title { font-size: 13px; font-weight: 600; line-height: 1.45; color: var(--tcr-ink); }
      .tcr-step-body { font-size: 12px; line-height: 1.6; color: var(--tcr-muted); }
      .tcr-step-warn { margin-top: 6px; font-size: 11.5px; line-height: 1.55; color: var(--dsw-alias-state-warn-primary, #b45309); }
      .tcr-step-link {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        align-self: flex-start;
        margin-top: auto;
        padding-top: 4px;
        color: var(--tcr-accent);
        font-size: 12px;
        font-weight: 500;
        text-decoration: underline;
        text-underline-offset: 3px;
      }
      .tcr-step-code {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        margin-top: auto;
        padding: 6px 6px 6px 9px;
        border: 1px solid var(--tcr-line);
        border-radius: 9px;
        background: var(--tcr-paper);
      }
      .tcr-step-code code {
        flex: 1 1 auto;
        min-width: 0;
        overflow-x: auto;
        font-family: var(--tcr-mono);
        font-size: 11px;
        line-height: 1.5;
        color: var(--tcr-ink);
        white-space: nowrap;
        scrollbar-width: none;
      }
      .tcr-step-code code::-webkit-scrollbar { display: none; }

      .tcr-drawers { display: flex; flex-direction: column; gap: 12px; }
      .tcr-drawer {
        border: 1px solid var(--tcr-line);
        border-radius: 15px;
        background: var(--tcr-card);
        overflow: hidden;
        transition: border-color 0.14s ease;
      }
      .tcr-drawer[data-open='true'] {
        border-color: color-mix(in srgb, var(--tcr-accent) 34%, var(--tcr-line));
      }
      .tcr-drawer-head {
        appearance: none;
        display: flex;
        align-items: center;
        gap: 10px;
        width: 100%;
        padding: 13px 16px;
        border: 0;
        background: transparent;
        color: inherit;
        font-size: inherit;
        text-align: left;
        cursor: pointer;
        transition: background 0.12s ease;
      }
      .tcr-drawer-head:hover { background: var(--tcr-hover); }
      .tcr-drawer-title { display: inline-flex; align-items: center; gap: 9px; flex: 0 0 auto; font-size: 14px; font-weight: 600; line-height: 1.4; }
      .tcr-drawer-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        flex: 0 0 auto;
        border: 1px solid var(--tcr-line-soft);
        border-radius: 8px;
        background: var(--tcr-surface-soft);
        color: var(--tcr-muted);
        transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
      }
      .tcr-drawer[data-open='true'] .tcr-drawer-icon {
        border-color: color-mix(in srgb, var(--tcr-accent) 34%, transparent);
        background: var(--tcr-accent-wash);
        color: var(--tcr-accent);
      }
      .tcr-drawer-summary {
        flex: 0 1 auto;
        margin-left: auto;
        min-width: 0;
        overflow: hidden;
        font-size: 12px;
        line-height: 1.4;
        color: var(--tcr-muted);
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .tcr-drawer-hair {
        height: 1px;
        min-width: 12px;
        flex: 1 1 16px;
        border-top: 1px dashed var(--tcr-line);
      }
      .tcr-drawer-chevron { display: flex; flex: 0 0 auto; color: var(--tcr-muted); transition: transform 0.15s ease; }
      .tcr-drawer[data-open='true'] .tcr-drawer-chevron { transform: rotate(180deg); }
      .tcr-drawer[data-open='true'] .tcr-drawer-head { border-bottom: 1px solid var(--tcr-line-soft); }
      .tcr-drawer-body { padding: 4px 18px 16px; background: var(--tcr-surface-soft); }
      .tcr-override-dot {
        width: 6px;
        height: 6px;
        flex: 0 0 auto;
        border-radius: 50%;
        background: var(--tcr-accent-fill);
        box-shadow: 0 0 0 3px var(--tcr-accent-wash);
      }

      .tcr-field {
        display: grid;
        grid-template-columns: minmax(0, 208px) minmax(0, 1fr);
        align-items: start;
        gap: 6px 18px;
        padding: 13px 0;
        border-top: 1px solid var(--tcr-line-soft);
      }
      .tcr-field:first-child { padding-top: 10px; border-top: 0; }
      .tcr-field-main { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
      .tcr-field-label { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 500; line-height: 1.45; color: var(--tcr-ink); }
      .tcr-field-hint { font-size: 11.5px; line-height: 1.55; color: var(--tcr-muted); }
      .tcr-field-control { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
      .tcr-field[data-inline='true'] .tcr-field-control { justify-content: flex-end; }

      .tcr-input, .tcr-select, .tcr-textarea {
        min-width: 0;
        border: 1px solid var(--tcr-line);
        border-radius: var(--tcr-r-ctl);
        background: var(--tcr-paper);
        color: var(--tcr-ink);
        padding: 7px 10px;
        font-family: var(--tcr-body);
        font-size: 12.5px;
        line-height: 1.5;
        transition: border-color 0.12s ease;
      }
      .tcr-input { height: 34px; font-family: var(--tcr-mono); font-size: 12px; }
      .tcr-textarea { width: 100%; min-height: 132px; resize: vertical; font-family: var(--tcr-mono); font-size: 12px; line-height: 1.6; }
      .tcr-select {
        height: 34px;
        padding-right: 27px;
        appearance: none;
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%236b7280' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
        background-repeat: no-repeat;
        background-position: right 9px center;
      }
      .tcr-select option { background: var(--tcr-card); color: var(--tcr-ink); }
      .tcr-input:focus, .tcr-select:focus, .tcr-textarea:focus { outline: 2px solid var(--tcr-accent); outline-offset: 1px; border-color: var(--tcr-accent); }
      .tcr-input:disabled, .tcr-select:disabled, .tcr-textarea:disabled { opacity: 0.5; }
      .tcr-field-control > .tcr-input, .tcr-field-control > .tcr-select { flex: 1 1 220px; max-width: 420px; }
      .tcr-input-num { flex: 0 0 auto !important; width: 128px; max-width: 128px !important; text-align: right; }

      .tcr-switch {
        appearance: none;
        position: relative;
        flex: 0 0 auto;
        width: 38px;
        height: 22px;
        padding: 0;
        border: 1px solid var(--tcr-line);
        border-radius: 999px;
        background: var(--tcr-line-soft);
        cursor: pointer;
        transition: background 0.15s ease, border-color 0.15s ease;
      }
      .tcr-switch::after {
        content: '';
        position: absolute;
        top: 2px;
        left: 2px;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: var(--tcr-paper);
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.22);
        transition: transform 0.15s ease;
      }
      .tcr-switch[aria-checked='true'] { border-color: transparent; background: var(--tcr-accent-fill); }
      .tcr-switch[aria-checked='true']::after {
        transform: translateX(16px);
        background: #201607;
      }
      .tcr-switch:focus-visible { outline: 2px solid var(--tcr-accent); outline-offset: 2px; }
      .tcr-switch:disabled { opacity: 0.45; cursor: not-allowed; }

      .tcr-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        height: 32px;
        padding: 0 12px;
        border: 1px solid var(--tcr-line);
        border-radius: var(--tcr-r-ctl);
        background: var(--tcr-card);
        color: var(--tcr-ink);
        font-family: var(--tcr-body);
        font-size: 12.5px;
        line-height: 1;
        white-space: nowrap;
        cursor: pointer;
        transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease, opacity 0.12s ease;
      }
      .tcr-btn:hover:not(:disabled) { background: var(--tcr-hover); border-color: color-mix(in srgb, var(--tcr-ink) 22%, transparent); }
      .tcr-btn:focus-visible { outline: 2px solid var(--tcr-accent); outline-offset: 2px; }
      .tcr-btn:disabled { opacity: 0.42; cursor: not-allowed; }
      .tcr-btn-primary:disabled { background: transparent; color: var(--tcr-muted); border-color: var(--tcr-line); }
      .tcr-btn-primary {
        border-color: transparent;
        background: var(--dsw-alias-button-primary-fill, #15181f);
        color: var(--dsw-alias-label-primary-foreground, #ffffff);
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
      }
      .tcr-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, #2b2f36); }
      .tcr-btn-ghost { border-color: transparent; background: transparent; color: var(--tcr-muted); }
      .tcr-btn-ghost:hover:not(:disabled) { background: var(--tcr-hover); border-color: transparent; color: var(--tcr-ink); }
      .tcr-btn-danger { border-color: color-mix(in srgb, var(--tcr-err) 35%, var(--tcr-line)); color: var(--tcr-err); }
      .tcr-btn-danger:hover:not(:disabled) { background: color-mix(in srgb, var(--tcr-err) 10%, transparent); }
      .tcr-btn-small { height: 28px; padding: 0 9px; border-radius: 8px; font-size: 11.5px; }
      .tcr-icon-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        flex: 0 0 auto;
        padding: 0;
        border: 1px solid transparent;
        border-radius: 7px;
        background: transparent;
        color: var(--tcr-muted);
        cursor: pointer;
      }
      .tcr-icon-btn:hover:not(:disabled) { background: var(--tcr-hover); color: var(--tcr-ink); }
      .tcr-icon-btn:focus-visible { outline: 2px solid var(--tcr-accent); outline-offset: 1px; }
      .tcr-icon-btn:disabled { opacity: 0.4; cursor: not-allowed; }

      .tcr-savebar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        margin-top: 6px;
        padding-top: 12px;
        border-top: 1px solid var(--tcr-line-soft);
      }
      .tcr-savebar-note { min-width: 0; font-size: 11.5px; line-height: 1.5; color: var(--tcr-muted); }
      .tcr-savebar-note[data-dirty='true'] { color: var(--tcr-warn); font-weight: 500; }
      .tcr-savebar-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .tcr-block { display: flex; flex-direction: column; gap: 8px; margin-top: 6px; padding-top: 12px; border-top: 1px dashed var(--tcr-line-soft); }
      .tcr-subhead {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 12px 0 2px;
        font-size: 12px;
        font-weight: 600;
        line-height: 1.5;
        color: var(--tcr-faint);
      }
      .tcr-subhead:first-child { padding-top: 8px; }
      .tcr-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 2px; }
      .tcr-hint { font-size: 11.5px; line-height: 1.55; color: var(--tcr-muted); }
      .tcr-inline-pq { display: flex; align-items: center; gap: 7px; font-size: 11.5px; line-height: 1.5; color: var(--tcr-pq); }

      .tcr-extra { display: flex; flex-direction: column; gap: 8px; }
      .tcr-extra-row { display: grid; grid-template-columns: 120px minmax(0, 1fr) 28px; align-items: center; gap: 8px; }
      .tcr-extra-row .tcr-input { width: 100%; }
      .tcr-extra-empty { font-size: 12px; color: var(--tcr-muted); }
      .tcr-code {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        padding: 8px 8px 8px 10px;
        border: 1px solid var(--tcr-line);
        border-radius: 9px;
        background: var(--tcr-card);
      }
      .tcr-code code {
        flex: 1 1 auto;
        min-width: 0;
        overflow-x: auto;
        font-family: var(--tcr-mono);
        font-size: 11.5px;
        line-height: 1.5;
        color: var(--tcr-ink);
        white-space: nowrap;
        scrollbar-width: none;
      }
      .tcr-code code::-webkit-scrollbar { display: none; }

      .tcr-alert {
        display: flex;
        flex-direction: column;
        gap: 3px;
        padding: 11px 13px;
        border: 1px solid var(--tcr-line);
        border-radius: var(--tcr-r-ctl);
        background: var(--tcr-card);
        font-size: 12.5px;
        line-height: 1.6;
      }
      .tcr-alert[data-tone='warn'] {
        border-color: color-mix(in srgb, var(--tcr-warn) 34%, var(--tcr-line));
        border-left: 3px solid var(--tcr-warn);
        background: color-mix(in srgb, var(--tcr-warn) 8%, var(--tcr-card));
      }
      .tcr-alert[data-tone='danger'] {
        border-color: color-mix(in srgb, var(--tcr-err) 34%, var(--tcr-line));
        border-left: 3px solid var(--tcr-err);
        background: color-mix(in srgb, var(--tcr-err) 8%, var(--tcr-card));
      }
      .tcr-alert-title { font-size: 12.5px; font-weight: 600; }
      .tcr-alert-body { color: var(--tcr-faint); overflow-wrap: anywhere; }

      .tcr-keeper {
        position: relative;
        overflow: hidden;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 16px 20px;
        padding: 18px 20px;
        border: 1px solid color-mix(in srgb, var(--tcr-accent) 20%, var(--tcr-line));
        border-radius: var(--tcr-r);
        background:
          radial-gradient(140% 180% at 0% 0%, var(--tcr-accent-wash), transparent 46%),
          radial-gradient(90% 140% at 100% 100%, color-mix(in srgb, var(--tcr-ribbon) 10%, transparent), transparent 48%),
          var(--tcr-card);
      }
      .tcr-keeper-stars { position: absolute; top: 6px; right: 92px; pointer-events: none; }
      .tcr-keeper-art { position: relative; flex: 0 0 auto; }
      .tcr-keeper-halo {
        position: absolute;
        inset: -5px;
        border: 1px dashed color-mix(in srgb, var(--tcr-accent) 36%, transparent);
        border-radius: 50%;
        pointer-events: none;
      }
      .tcr-keeper-art .tcr-portrait {
        position: relative;
        display: block;
        width: 88px;
        height: 88px;
        border: 2px solid var(--tcr-card);
        border-radius: 50%;
        box-shadow: 0 0 0 1px var(--tcr-line);
        object-fit: cover;
        object-position: 50% 45%;
      }
      .tcr-keeper-art .tcr-bow { position: absolute; top: -7px; right: -9px; transform: rotate(9deg); }
      .tcr-keeper-copy { position: relative; flex: 1 1 260px; min-width: 0; }
      .tcr-keeper-title {
        display: flex;
        align-items: center;
        gap: 8px;
        color: var(--tcr-ink);
        font-family: var(--tcr-display);
        font-size: 19px;
        font-weight: 600;
        line-height: 1.25;
      }
      .tcr-keeper-badge {
        display: inline-flex;
        flex: 0 0 auto;
        padding: 3px;
        border: 1px solid var(--tcr-line-soft);
        border-radius: 8px;
        background: var(--tcr-paper);
      }
      .tcr-keeper-title-star { display: inline-flex; color: var(--tcr-accent); opacity: 0.78; }
      .tcr-keeper-text { max-width: 44em; margin-top: 6px; color: var(--tcr-muted); font-size: 12.5px; line-height: 1.65; }
      .tcr-keeper-credit { margin-top: 7px; color: var(--tcr-faint); font-size: 10.5px; letter-spacing: 0.02em; }
      .tcr-keeper-plush {
        position: relative;
        display: flex;
        width: 72px;
        height: 72px;
        flex: 0 0 auto;
        margin-left: auto;
        align-items: center;
        justify-content: center;
        border: 1px dashed color-mix(in srgb, var(--tcr-ribbon) 42%, var(--tcr-line));
        border-radius: 50%;
        background: radial-gradient(
          circle,
          var(--tcr-accent-wash),
          color-mix(in srgb, var(--tcr-ribbon) 10%, transparent) 68%,
          transparent
        );
        color: var(--tcr-ink);
        opacity: 0.92;
      }
      .tcr-keeper-plush-ring {
        position: absolute;
        inset: 5px;
        border: 1px solid var(--tcr-line-soft);
        border-radius: 50%;
        pointer-events: none;
      }

      .tcr-panel {
        overflow: hidden;
        display: flex;
        flex-direction: column;
        gap: 12px;
        padding: 16px 18px;
        border: 1px solid var(--tcr-line);
        border-radius: 15px;
        background: var(--tcr-card);
      }
      .tcr-panel-head { display: flex; align-items: center; gap: 9px; }
      .tcr-panel-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        flex: 0 0 auto;
        border: 1px solid var(--tcr-line-soft);
        border-radius: 8px;
        background: var(--tcr-surface-soft);
        color: var(--tcr-accent);
      }

      .tcr-facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 26px; }
      .tcr-fact { display: flex; align-items: baseline; justify-content: space-between; gap: 14px; min-width: 0; padding: 8px 0; border-bottom: 1px solid var(--tcr-line-soft); }
      .tcr-fact dt { flex: 0 0 auto; font-size: 11.5px; color: var(--tcr-muted); }
      .tcr-fact dd { min-width: 0; margin: 0; overflow-wrap: anywhere; text-align: right; font-size: 12.5px; color: var(--tcr-ink); font-variant-numeric: tabular-nums; }
      .tcr-mono { font-family: var(--tcr-mono); font-size: 11.5px; }

      .tcr-recent { display: flex; flex-direction: column; }
      .tcr-recent-row {
        display: grid;
        grid-template-columns: 1.4fr 0.6fr 0.9fr 0.6fr 0.7fr;
        gap: 10px;
        align-items: baseline;
        min-width: 0;
        padding: 8px 0;
        border-bottom: 1px solid var(--tcr-line-soft);
        font-size: 12px;
      }
      .tcr-recent-row:last-child { border-bottom: 0; }
      .tcr-recent-head { font-size: 11px; color: var(--tcr-muted); }
      .tcr-recent-row > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .tcr-recent-empty { padding: 4px 0; font-size: 12px; color: var(--tcr-muted); }

      .tcr-log-card { padding: 0; }
      .tcr-log { margin: 0; }
      .tcr-log summary {
        display: flex;
        align-items: center;
        gap: 9px;
        padding: 13px 18px;
        background: transparent;
        font-family: var(--tcr-display);
        font-size: 15px;
        font-weight: 600;
        cursor: pointer;
        list-style: none;
        transition: background 0.12s ease;
      }
      .tcr-log summary:hover { background: var(--tcr-hover); }
      .tcr-log summary::-webkit-details-marker { display: none; }
      .tcr-log-chevron { display: inline-flex; margin-left: auto; color: var(--tcr-muted); transition: transform 0.15s ease; }
      .tcr-log[open] .tcr-log-chevron { transform: rotate(180deg); }
      .tcr-log .tcr-log-hint { margin: 0 18px 8px; }
      .tcr-log-body {
        max-height: 220px;
        margin: 0 18px 16px;
        overflow: auto;
        padding: 10px 12px;
        border: 1px solid var(--tcr-line);
        border-radius: var(--tcr-r-ctl);
        background: var(--tcr-paper);
        font-family: var(--tcr-mono);
        font-size: 11px;
        line-height: 1.65;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }

      .tcr-install {
        display: flex;
        flex-direction: column;
        gap: 9px;
        padding: 16px 18px;
        border: 1px solid var(--tcr-line);
        border-radius: 15px;
        background: var(--tcr-card);
      }
      .tcr-install-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
      .tcr-install-title-wrap { display: flex; align-items: center; gap: 9px; }
      .tcr-install-dot {
        width: 8px;
        height: 8px;
        flex: 0 0 auto;
        border-radius: 50%;
        background: var(--tcr-ok);
        box-shadow: 0 0 0 4px color-mix(in srgb, var(--tcr-ok) 16%, transparent);
      }
      .tcr-install[data-missing='true'] .tcr-install-dot {
        background: var(--tcr-err);
        box-shadow: 0 0 0 4px color-mix(in srgb, var(--tcr-err) 16%, transparent);
      }
      .tcr-install-title { font-family: var(--tcr-display); font-size: 16px; font-weight: 600; line-height: 1.35; }
      .tcr-install-status { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; }
      .tcr-install-body { font-size: 12px; line-height: 1.6; color: var(--tcr-muted); overflow-wrap: anywhere; }
      .tcr-progress { height: 5px; overflow: hidden; border-radius: 999px; background: var(--tcr-line-soft); }
      .tcr-progress-bar { height: 100%; border-radius: inherit; background: linear-gradient(90deg, var(--tcr-accent), var(--tcr-accent-fill)); transition: width 0.25s ease; }
      .tcr-warning-list { margin: 6px 0 0; padding-left: 18px; font-size: 12px; line-height: 1.6; color: var(--tcr-warn); }

      .tcr-empty { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 12px 0; font-size: 12.5px; color: var(--tcr-muted); }
      .tcr-empty-title { font-family: var(--tcr-display); font-size: 17px; line-height: 1.3; color: var(--tcr-ink); }
      .tcr-skeleton { display: flex; flex-direction: column; gap: 10px; padding: 6px 0; }
      .tcr-skeleton-line {
        height: 12px;
        border-radius: 6px;
        background: linear-gradient(90deg, var(--tcr-line-soft) 0%, var(--tcr-line) 50%, var(--tcr-line-soft) 100%);
        background-size: 200% 100%;
        animation: tcr-shimmer 1.6s ease-in-out infinite;
      }
      .tcr-footer {
        display: flex;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        padding-top: 8px;
        border-top: 1px solid var(--tcr-line-soft);
        font-size: 11px;
        line-height: 1.6;
        color: var(--tcr-muted);
      }

      @keyframes tcr-reveal { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0 0 0 0); } }
      @keyframes tcr-march { to { stroke-dashoffset: -13; } }
      @keyframes tcr-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }

      @container (max-width: 620px) {
        .tcr-title { font-size: 21px; }
        .tcr-head-ornament { display: none; }
        .tcr-nav { justify-content: space-between; gap: 0; }
        .tcr-tab { flex: 1 1 0; justify-content: center; gap: 6px; padding: 10px 2px 9px; font-size: 12.5px; }
        .tcr-tab-icon { display: none; }
        .tcr-phase { font-size: 24px; }
        .tcr-hero-actions { width: 100%; margin-top: 4px; margin-left: 0; }
        .tcr-hero-actions .tcr-btn { flex: 0 0 auto; }
        .tcr-wire-card { padding: 8px 10px; }
        .tcr-wire { height: 44px; }
        .tcr-wire-cat { width: 38px; height: 44px; }
        .tcr-wire-seg, .tcr-wire-seg svg.tcr-wire-svg { height: 44px; }
        .tcr-wire-beacon { top: 26px; width: 40px; height: 20px; }
        .tcr-wire-device { width: 30px; height: 44px; }
        .tcr-ticket { grid-template-columns: minmax(0, 1fr); }
        .tcr-ticket-main { padding: 16px 16px 14px; }
        .tcr-ticket-side {
          flex-direction: row;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          padding: 12px 16px;
          border-top: 1.5px dashed var(--tcr-ticket-line);
          border-left: 0;
        }
        .tcr-ticket-side-top { flex-direction: row; gap: 10px; }
        .tcr-ticket-side-meta { align-items: flex-start; gap: 4px; }
        .tcr-ticket-dots { display: none; }
        .tcr-ticket-side::before { top: -7.5px; left: -7.5px; bottom: auto; }
        .tcr-ticket-side::after { top: -7.5px; right: -7.5px; left: auto; bottom: auto; }
        .tcr-ticket-side .tcr-seal { width: 48px; height: 48px; }
        .tcr-ticket-side .tcr-barcode { width: 64px; height: 20px; margin: 0 0 0 auto; }
        .tcr-ticket-side .tcr-seal .tcr-bow { width: 18px; height: auto; top: -5px; right: -5px; }
        .tcr-ticket-address { flex-basis: 160px; font-size: 12px; }
        .tcr-ticket-qr { padding: 10px; align-self: stretch; width: auto; }
        .tcr-qr-plate { width: 132px; height: 132px; padding: 8px; }
        .tcr-steps { gap: 12px; }
        .tcr-keeper { gap: 12px 14px; padding: 16px; }
        .tcr-keeper-stars { display: none; }
        .tcr-keeper-art .tcr-portrait { width: 68px; height: 68px; }
        .tcr-keeper-title { font-size: 17px; }
        .tcr-keeper-plush { display: none; }
        .tcr-seal-img { width: 38px; height: 38px; }
        .tcr-drawer-head {
          display: grid;
          grid-template-columns: minmax(0, 1fr) 18px;
          grid-template-areas: 'title chevron' 'summary summary';
          row-gap: 4px;
          padding: 12px 14px;
        }
        .tcr-drawer-title { grid-area: title; }
        .tcr-drawer-chevron { grid-area: chevron; }
        .tcr-drawer-hair { display: none; }
        .tcr-drawer-summary { grid-area: summary; margin-left: 37px; white-space: normal; overflow: visible; text-overflow: clip; }
        .tcr-drawer-body { padding: 4px 14px 14px; }
        .tcr-field { grid-template-columns: minmax(0, 1fr); gap: 6px; }
        .tcr-field[data-inline='true'] .tcr-field-control { justify-content: flex-start; }
        .tcr-field-control > .tcr-input, .tcr-field-control > .tcr-select { flex-basis: 100%; max-width: none; }
        .tcr-input, .tcr-select { height: 40px; font-size: 16px; }
        .tcr-input { font-size: 15px; }
        .tcr-textarea { font-size: 16px; }
        .tcr-btn { height: 40px; }
        .tcr-btn-small { height: 32px; }
        .tcr-icon-btn { width: 34px; height: 34px; }
        .tcr-switch { width: 44px; height: 26px; }
        .tcr-switch::after { width: 20px; height: 20px; }
        .tcr-switch[aria-checked='true']::after { transform: translateX(18px); }
        .tcr-savebar { flex-direction: column; align-items: stretch; }
        .tcr-savebar-actions .tcr-btn { flex: 1 1 0; }
        .tcr-extra-row { grid-template-columns: minmax(0, 1fr) 36px; }
        .tcr-extra-row > .tcr-input:first-child { grid-column: 1 / -1; }
        .tcr-panel, .tcr-install { padding: 14px; }
        .tcr-panel.tcr-log-card { padding: 0; }
        .tcr-log summary { padding: 13px 14px; }
        .tcr-log .tcr-log-hint { margin: 0 14px 8px; }
        .tcr-log-body { margin: 0 14px 14px; }
        .tcr-facts { grid-template-columns: minmax(0, 1fr); }
        .tcr-recent-row { grid-template-columns: 1.5fr 0.7fr 0.8fr; }
        .tcr-recent-row > :nth-child(4), .tcr-recent-row > :nth-child(5) { display: none; }
        .tcr-footer { flex-direction: column; gap: 4px; }
      }
      @container (max-width: 480px) {
        .tcr-steps { grid-template-columns: minmax(0, 1fr); gap: 12px; }
      }
      @container (max-width: 380px) {
        .tcr-ticket-wordrow { display: none; }
        .tcr-ticket-number { font-size: 10px; }
        .tcr-tab { font-size: 12px; gap: 5px; }
      }
      @media (max-width: 767px) {
        .tcr-page { padding: 20px 14px 32px; }
      }
      @media (prefers-reduced-motion: reduce) {
        .tcr-wire-seg, .tcr-wire-path, .tcr-skeleton-line { animation: none !important; }
        .tcr-btn, .tcr-switch, .tcr-tab, .tcr-drawer-chevron, .tcr-ticket-btn, .tcr-drawer-head, .tcr-log-chevron { transition: none !important; }
      }
    `;
    /* ---------------------------------------------------------------------
     * Helpers
     * ------------------------------------------------------------------- */

    /** @param {string|undefined} phase - tailcat phase. @returns {string} visual state. */
    function phaseState(phase) {
      if (phase === 'online') return 'online';
      if (phase === 'error') return 'error';
      if (phase === 'starting' || phase === 'restarting' || phase === 'stopping') return 'pending';
      return 'idle';
    }

    /**
     * @param {number} ms - duration.
     * @param {Function} t - translator.
     * @returns {string} human duration for the status line.
     */
    function formatUptime(ms, t) {
      if (!Number.isFinite(ms) || ms < 0) return t('unknown');
      if (ms < 60_000) return t('uptimeSeconds', { n: Math.max(1, Math.round(ms / 1_000)) });
      if (ms < 3_600_000) return t('uptimeMinutes', { n: Math.floor(ms / 60_000) });
      if (ms < 86_400_000) {
        return t('uptimeHours', { h: Math.floor(ms / 3_600_000), m: Math.floor((ms % 3_600_000) / 60_000) });
      }
      return t('uptimeDays', { d: Math.floor(ms / 86_400_000), h: Math.floor((ms % 86_400_000) / 3_600_000) });
    }

    /**
     * @param {number|null|undefined} ms - duration.
     * @returns {string} compact duration for connection rows.
     */
    function formatDuration(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms)) return '—';
      if (ms < 1_000) return `${Math.round(ms)} ms`;
      if (ms < 60_000) return `${(ms / 1_000).toFixed(1)} s`;
      return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1_000)}s`;
    }

    /**
     * @param {string|null|undefined} iso - timestamp.
     * @returns {string} local clock time.
     */
    function formatClock(iso) {
      if (!iso) return '—';
      try {
        return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(iso));
      } catch {
        return String(iso);
      }
    }

    /**
     * @param {number|null|undefined} bytes - byte count.
     * @returns {string} compact size for installer progress.
     */
    function formatBytes(bytes) {
      if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
      if (bytes < 1_024) return `${bytes} B`;
      if (bytes < 1_048_576) return `${(bytes / 1_024).toFixed(1)} KB`;
      return `${(bytes / 1_048_576).toFixed(1)} MB`;
    }

    /**
     * Turn the server QR matrix into one crisp SVG path plus quiet zone.
     * @param {{ size: number, rows: string[] }} matrix - matrix from the Host.
     * @param {number} [quietZone] - white border in modules.
     * @returns {{ viewBox: string, path: string }} geometry.
     */
    function qrGeometry(matrix, quietZone = 2) {
      const total = matrix.size + quietZone * 2;
      let path = '';
      for (let row = 0; row < matrix.rows.length; row += 1) {
        const bits = matrix.rows[row];
        let column = 0;
        while (column < bits.length) {
          if (bits[column] !== '1') {
            column += 1;
            continue;
          }
          const start = column;
          while (column < bits.length && bits[column] === '1') column += 1;
          path += `M${start + quietZone} ${row + quietZone}h${column - start}v1h-${column - start}z`;
        }
      }
      return { viewBox: `0 0 ${total} ${total}`, path };
    }

    /**
     * Copy text through the async clipboard API, with a legacy fallback for
     * browsers that only allow copy from a user-gesture-owned textarea.
     * @param {string} text - payload.
     * @returns {Promise<boolean>} whether the copy succeeded.
     */
    async function copyText(text) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        try {
          const area = document.createElement('textarea');
          area.value = text;
          area.style.position = 'fixed';
          area.style.top = '-1000px';
          area.style.opacity = '0';
          document.body.appendChild(area);
          area.select();
          const ok = document.execCommand('copy');
          area.remove();
          return ok;
        } catch {
          return false;
        }
      }
    }

    /**
     * @param {Function} t - translator.
     * @param {string} key - translation key.
     * @param {object} [params] - named placeholders.
     * @returns {string} translated copy.
     */
    function translate(t, key, params) {
      return params ? t(key, params) : t(key);
    }

    /**
     * @param {object|undefined} sources - per-field origin map.
     * @param {string} key - setting key.
     * @returns {boolean} whether the panel overrides the profile value.
     */
    function overridden(sources, key) {
      return Boolean(sources && sources[key] === 'panel');
    }

    /* ---------------------------------------------------------------------
     * Icons
     * ------------------------------------------------------------------- */

    /** @param {object} props - icon size. */
    function ChevronIcon({ size = 16 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M4 6l4 4 4-4', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      );
    }

    /** @param {object} props - icon size. */
    function CloseIcon({ size = 14 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M4 4l8 8M12 4l-8 8', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
      );
    }

    /** @param {object} props - icon size. */
    function CopyIcon({ size = 13 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: 5.6, y: 5.6, width: 7.8, height: 7.8, rx: 1.8, stroke: 'currentColor', strokeWidth: 1.3 }),
        h('path', {
          d: 'M10.4 5.6V4.1a1.1 1.1 0 0 0-1.1-1.1H4.1A1.1 1.1 0 0 0 3 4.1v5.2a1.1 1.1 0 0 0 1.1 1.1h1.5',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
        }),
      );
    }

    /** @param {object} props - icon size. */
    function CheckIcon({ size = 13 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M3.5 8.5l3 3 6-7', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      );
    }

    /** @param {object} props - icon size. */
    function EyeIcon({ size = 13, off = false }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', {
          d: 'M1.8 8s2.2-4 6.2-4 6.2 4 6.2 4-2.2 4-6.2 4S1.8 8 1.8 8Z',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinejoin: 'round',
        }),
        h('circle', { cx: 8, cy: 8, r: 1.9, stroke: 'currentColor', strokeWidth: 1.3 }),
        off
          ? h('path', { d: 'M2.6 2.6l10.8 10.8', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' })
          : null,
      );
    }

    /** @param {object} props - icon size. */
    function QrIcon({ size = 13 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: 2.2, y: 2.2, width: 4.6, height: 4.6, rx: 0.8, stroke: 'currentColor', strokeWidth: 1.2 }),
        h('rect', { x: 9.2, y: 2.2, width: 4.6, height: 4.6, rx: 0.8, stroke: 'currentColor', strokeWidth: 1.2 }),
        h('rect', { x: 2.2, y: 9.2, width: 4.6, height: 4.6, rx: 0.8, stroke: 'currentColor', strokeWidth: 1.2 }),
        h('path', { d: 'M9.4 9.4h1.8v1.8H9.4zM12 12h1.8v1.8H12zM9.4 12.9h1.2v1.2H9.4z', fill: 'currentColor' }),
      );
    }

    /** @param {object} props - icon size. */
    function TrashIcon({ size = 14 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M2.8 4.3h10.4M6.5 4.3V2.9h3v1.4M4.4 4.3l.5 8.2h6.2l.5-8.2', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      );
    }

    /** @param {object} props - icon size. */
    function PlusIcon({ size = 13 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M8 3.5v9M3.5 8h9', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
      );
    }

    /** @param {object} props - icon size. */
    function LatticeIcon({ size = 18 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': 'true' },
        h('path', {
          d: 'M10 1.8 17 5.9v8.2l-7 4.1-7-4.1V5.9l7-4.1Z',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinejoin: 'round',
        }),
        h('path', { d: 'M10 1.8v8.2l7 4.1M10 10 3 14.1', stroke: 'currentColor', strokeWidth: 1, opacity: 0.55 }),
        h('circle', { cx: 10, cy: 10, r: 1.5, fill: 'currentColor' }),
      );
    }

    /** @param {object} props - icon size. */
    function ExternalIcon({ size = 12 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', {
          d: 'M6.2 3H3.9A1.4 1.4 0 0 0 2.5 4.4v7.7A1.4 1.4 0 0 0 3.9 13.5h7.7a1.4 1.4 0 0 0 1.4-1.4V9.8M9.3 2.2h4.5v4.5M13.8 2.2 7.6 8.4',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      );
    }

    /** @param {object} props - dot matrix size. */
    function DotMatrixIcon({ size = 16 }) {
      const dot = (cx, cy, fill = 'currentColor', opacity = 1, r = 1.45) =>
        h('circle', { cx, cy, r, fill, opacity });
      return h(
        'svg',
        { className: 'tcr-dot-grid', width: size, height: size, viewBox: '0 0 18 18', 'aria-hidden': 'true', focusable: 'false' },
        dot(3.5, 3.5, 'currentColor', 0.72),
        dot(9, 3.5),
        dot(14.5, 3.5, 'currentColor', 0.72),
        dot(3.5, 9),
        dot(9, 9, 'var(--tcr-accent-fill)', 1, 1.65),
        dot(14.5, 9),
        dot(3.5, 14.5, 'currentColor', 0.72),
        dot(9, 14.5),
        dot(14.5, 14.5, 'currentColor', 0.72),
      );
    }

    /** @param {object} props - four-point star size. */
    function NightStarIcon({ size = 14 }) {
      return h(
        'svg',
        { className: 'tcr-night-star', width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' },
        h('path', { d: 'M8 1.5 9.4 6.6 14.5 8 9.4 9.4 8 14.5 6.6 9.4 1.5 8 6.6 6.6Z', fill: 'currentColor' }),
        h('circle', { cx: 13.2, cy: 2.8, r: 1, fill: 'currentColor', opacity: 0.65 }),
      );
    }

    /** Decorative constellation filigree for the pairing ticket header. */
    function TicketConstellation() {
      return h(
        'svg',
        { className: 'tcr-ticket-constellation', width: 64, height: 16, viewBox: '0 0 64 16', 'aria-hidden': 'true', focusable: 'false' },
        h('path', { d: 'M9.5 4.2A4.2 4.2 0 1 0 13.4 10a3.4 3.4 0 1 1-3.9-5.8Z', fill: 'currentColor', opacity: 0.78 }),
        h('path', { d: 'M18 8h15', stroke: 'currentColor', strokeWidth: 0.9, strokeDasharray: '2 3', opacity: 0.38 }),
        h('path', { d: 'M38 3.2 39 7l3.8 1-3.8 1-1 3.8-1-3.8L33.2 8 37 7Z', fill: 'var(--tcr-accent-fill)', opacity: 0.88 }),
        h('g', { fill: 'currentColor', opacity: 0.62 },
          h('circle', { cx: 51, cy: 4, r: 1.05 }),
          h('circle', { cx: 55, cy: 4, r: 1.05 }),
          h('circle', { cx: 59, cy: 4, r: 1.05 }),
          h('circle', { cx: 51, cy: 8, r: 1.05 }),
          h('circle', { cx: 55, cy: 8, r: 1.2, fill: 'var(--tcr-accent-fill)', opacity: 1 }),
          h('circle', { cx: 59, cy: 8, r: 1.05 }),
          h('circle', { cx: 51, cy: 12, r: 1.05 }),
          h('circle', { cx: 55, cy: 12, r: 1.05 }),
          h('circle', { cx: 59, cy: 12, r: 1.05 }),
        ),
      );
    }

    /** Subtle lattice watermark behind the post-quantum callout. */
    function PqWatermark() {
      return h(
        'svg',
        { className: 'tcr-pq-watermark', width: 120, height: 120, viewBox: '0 0 120 120', 'aria-hidden': 'true', focusable: 'false' },
        h('g', { fill: 'none', stroke: 'currentColor', strokeWidth: 1.2 },
          h('path', { d: 'M60 10 103 35v50L60 110 17 85V35Z' }),
          h('path', { d: 'M60 28 88 44v32L60 92 32 76V44Z', opacity: 0.65 }),
          h('path', { d: 'M60 10v100M17 35l86 50M103 35 17 85', opacity: 0.4 }),
        ),
        h('circle', { cx: 60, cy: 60, r: 3.5, fill: 'currentColor' }),
      );
    }

    /** @param {{ size?: number }} props - play icon size. */
    function PlayIcon({ size = 12 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'currentColor', 'aria-hidden': 'true' },
        h('path', { d: 'M4.6 3.1a.6.6 0 0 1 .9-.5l7.4 4.9a.6.6 0 0 1 0 1l-7.4 4.9a.6.6 0 0 1-.9-.5V3.1Z' }),
      );
    }

    /** @param {{ size?: number }} props - stop icon size. */
    function StopIcon({ size = 12 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: 3.5, y: 3.5, width: 9, height: 9, rx: 1.6, stroke: 'currentColor', strokeWidth: 1.45 }),
      );
    }

    /** @param {{ size?: number }} props - restart icon size. */
    function RestartIcon({ size = 13 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M13.2 7.6A5.2 5.2 0 1 1 11.7 4.2', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
        h('path', { d: 'M13.3 2.7v2.9h-2.9', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      );
    }

    /** @param {{ size?: number }} props - rotate icon size. */
    function RotateIcon({ size = 13 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M3.2 5.4A5.1 5.1 0 0 1 12.6 4.4M12.8 10.6a5.1 5.1 0 0 1-9.4 1', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
        h('path', { d: 'M10.4 4.7h2.6V2.1M5.6 11.3H3v2.6', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      );
    }

    /** @param {{ id: string, size?: number }} props - room tab icon. */
    function RoomIcon({ id, size = 14 }) {
      if (id === 'settings') {
        return h(
          'svg',
          { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
          h('path', { d: 'M2.5 4.5h11M2.5 8h11M2.5 11.5h11', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round' }),
          h('circle', { cx: 5.5, cy: 4.5, r: 1.4, fill: 'var(--tcr-paper)', stroke: 'currentColor', strokeWidth: 1.3 }),
          h('circle', { cx: 10.5, cy: 8, r: 1.4, fill: 'var(--tcr-paper)', stroke: 'currentColor', strokeWidth: 1.3 }),
          h('circle', { cx: 6.5, cy: 11.5, r: 1.4, fill: 'var(--tcr-paper)', stroke: 'currentColor', strokeWidth: 1.3 }),
        );
      }
      if (id === 'diagnostics') {
        return h(
          'svg',
          { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
          h('path', { d: 'M1.8 8.5h2.7l1.7-4.4 2.8 7.6 1.8-4.7 1.2 1.5h2.2', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        );
      }
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M8 1.9 9.5 6.5 14.1 8 9.5 9.5 8 14.1 6.5 9.5 1.9 8 6.5 6.5Z', stroke: 'currentColor', strokeWidth: 1.35, strokeLinejoin: 'round' }),
      );
    }

    /** @param {{ id: string, size?: number }} props - drawer category icon. */
    function DrawerIcon({ id, size = 15 }) {
      if (id === 'relay') {
        return h(
          'svg',
          { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
          h('circle', { cx: 3.2, cy: 8, r: 1.7, stroke: 'currentColor', strokeWidth: 1.35 }),
          h('circle', { cx: 12.8, cy: 4.2, r: 1.7, stroke: 'currentColor', strokeWidth: 1.35 }),
          h('circle', { cx: 12.8, cy: 11.8, r: 1.7, stroke: 'currentColor', strokeWidth: 1.35 }),
          h('path', { d: 'M4.8 7.4 11.2 4.8M4.8 8.6l6.4 2.6', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round' }),
        );
      }
      if (id === 'address') {
        return h(
          'svg',
          { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
          h('circle', { cx: 8, cy: 8, r: 5.6, stroke: 'currentColor', strokeWidth: 1.35 }),
          h('path', { d: 'M10.4 5.6 8.9 9.1 5.6 10.4 7.1 6.9Z', stroke: 'currentColor', strokeWidth: 1.35, strokeLinejoin: 'round' }),
        );
      }
      if (id === 'access') {
        return h(
          'svg',
          { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
          h('path', { d: 'M8 2.1 13.1 4.2v3.7c0 3-2.1 5-5.1 6-3-1-5.1-3-5.1-6V4.2Z', stroke: 'currentColor', strokeWidth: 1.35, strokeLinejoin: 'round' }),
          h('path', { d: 'M6.1 8.1 7.4 9.4 10.1 6.6', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        );
      }
      if (id === 'automation') {
        return h(
          'svg',
          { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
          h('path', { d: 'M12.8 6.4A5.1 5.1 0 0 0 3.7 5M3.2 9.6A5.1 5.1 0 0 0 12.3 11', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round' }),
          h('path', { d: 'M13 3.7v2.8h-2.8M3 12.3V9.5h2.8', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', strokeLinejoin: 'round' }),
          h('circle', { cx: 8, cy: 8, r: 1.2, fill: 'currentColor' }),
        );
      }
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('circle', { cx: 5.4, cy: 8, r: 2.6, stroke: 'currentColor', strokeWidth: 1.35 }),
        h('path', { d: 'M8 8h5.5M11.6 8v2.2M13.5 8v1.6', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      );
    }

    /** @param {{ id: string, size?: number }} props - diagnostics section icon. */
    function DiagIcon({ id, size = 15 }) {
      if (id === 'program') {
        return h(
          'svg',
          { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
          h('rect', { x: 2.2, y: 3, width: 11.6, height: 10, rx: 2.2, stroke: 'currentColor', strokeWidth: 1.35 }),
          h('path', { d: 'M5.1 6.4 7.2 8 5.1 9.6M8.5 9.8h2.6', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        );
      }
      if (id === 'recent') {
        return h(
          'svg',
          { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
          h('path', { d: 'M2.5 5.6h9.6M9.6 3.2 12.1 5.6 9.6 8M13.5 10.4H3.9M6.4 8 3.9 10.4 6.4 12.8', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        );
      }
      if (id === 'log') {
        return h(
          'svg',
          { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
          h('path', { d: 'M3.4 2.4h6.4l2.8 2.8v8.4H3.4Z', stroke: 'currentColor', strokeWidth: 1.35, strokeLinejoin: 'round' }),
          h('path', { d: 'M9.8 2.4v2.8h2.8M5.6 8h4.8M5.6 10.6h3.6', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round' }),
        );
      }
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: 2.6, y: 2.6, width: 10.8, height: 10.8, rx: 2.4, stroke: 'currentColor', strokeWidth: 1.35 }),
        h('path', { d: 'M5.4 6h5.2M5.4 8.4h5.2M5.4 10.8h3.2', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round' }),
      );
    }

    /**
     * The artwork icon, used in the page header. The same file is exported as
     * the package icon; embedding it keeps the client bundle self-contained.
     * @param {{ size?: number }} props - mark size.
     */
    function BrandMark({ size = 34 }) {
      return h('img', {
        className: 'tcr-brand-img',
        src: BRAND_ICON,
        alt: '',
        width: size,
        height: size,
        decoding: 'async',
      });
    }

    /**
     * A circular crop of the character portrait, used by the ticket stamp and
     * the keeper card. Decorative, so the alternative text stays empty.
     * @param {{ size?: number, className?: string }} props - size and extra class.
     */
    function PortraitMark({ size = 34, className = '' }) {
      return h('img', {
        className: `tcr-portrait${className ? ` ${className}` : ''}`,
        src: KEEPER_PORTRAIT,
        alt: '',
        width: size,
        height: size,
        decoding: 'async',
      });
    }

    /**
     * A small ribbon bow, echoing the one in the artwork.
     * @param {{ size?: number }} props - rendered width.
     */
    function RibbonBow({ size = 26 }) {
      return h(
        'svg',
        {
          className: 'tcr-bow',
          width: size,
          height: Math.round(size * 0.72),
          viewBox: '0 0 32 23',
          'aria-hidden': 'true',
          focusable: 'false',
        },
        h(
          'g',
          {
            fill: 'var(--tcr-ribbon)',
            stroke: 'var(--tcr-ribbon-deep)',
            strokeWidth: 1.1,
            strokeLinejoin: 'round',
          },
          h('path', { d: 'M15 11C10.2 3.6 2.2 4.4 3.3 11c-1.1 6.6 6.9 7.4 11.7 0Z' }),
          h('path', { d: 'M17 11c4.8-7.4 12.8-6.6 11.7 0 1.1 6.6-6.9 7.4-11.7 0Z' }),
          h('path', { d: 'M15.1 13.2 12.7 20l3.3-1.7 1.2 2.8 1.2-2.8 3.3 1.7-2.4-6.8Z' }),
          h('circle', { cx: 16, cy: 11, r: 2.2, fill: 'var(--tcr-ribbon-soft)', strokeWidth: 1 }),
        ),
      );
    }

    /**
     * The pixel-cat plush from the artwork, as a small sticker. The head uses
     * `currentColor` and the belly uses the panel background, so the cat reads
     * in both themes without a second asset.
     * @param {{ size?: number }} props - rendered size.
     */
    function PixelCat({ size = 28 }) {
      const block = (x, y, width, height, fill) => h('rect', { x, y, width, height, fill });
      return h(
        'svg',
        {
          className: 'tcr-pixel-cat',
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          shapeRendering: 'crispEdges',
          'aria-hidden': 'true',
          focusable: 'false',
        },
        h('g', { fill: 'currentColor' }, block(2, 1, 3, 4), block(11, 1, 3, 4), block(4, 3, 8, 2), block(3, 4, 10, 7)),
        h('g', { fill: 'var(--tcr-ribbon)' }, block(2, 2, 1, 2), block(13, 2, 1, 2), block(7, 8, 2, 1)),
        h('g', { fill: 'var(--tcr-paper)' }, block(5, 6, 2, 2), block(9, 6, 2, 2), block(4, 11, 8, 3)),
        h('g', { fill: 'currentColor' }, block(5, 6, 1, 1), block(9, 6, 1, 1), block(6, 12, 1, 1), block(8, 12, 1, 1), block(7, 13, 1, 1)),
      );
    }

    /**
     * The quiet paper card at the end of the overview. It is decoration and
     * attribution only: no action, no live state.
     * @param {{ t: Function }} props - translator.
     */
    function Keeper({ t }) {
      return h(
        'section',
        { className: 'tcr-keeper', 'data-testid': 'keeper', 'aria-labelledby': 'tcr-keeper-title' },
        h(
          'svg',
          { className: 'tcr-keeper-stars', width: 120, height: 44, viewBox: '0 0 120 44', 'aria-hidden': 'true', focusable: 'false' },
          h('path', { d: 'M24 8 25.2 12.8 30 14 25.2 15.2 24 20 22.8 15.2 18 14 22.8 12.8Z', fill: 'var(--tcr-accent-fill)', opacity: 0.36 }),
          h('path', { d: 'M76 22 76.9 25.1 80 26 76.9 26.9 76 30 75.1 26.9 72 26 75.1 25.1Z', fill: 'var(--tcr-ribbon)', opacity: 0.45 }),
          h('circle', { cx: 52, cy: 11, r: 1.4, fill: 'var(--tcr-accent-fill)', opacity: 0.35 }),
          h('circle', { cx: 102, cy: 12, r: 1.2, fill: 'var(--tcr-ribbon)', opacity: 0.45 }),
          h('circle', { cx: 92, cy: 34, r: 1.1, fill: 'var(--tcr-accent-fill)', opacity: 0.3 }),
        ),
        h(
          'div',
          { className: 'tcr-keeper-art' },
          h('span', { className: 'tcr-keeper-halo', 'aria-hidden': 'true' }),
          h(PortraitMark, { size: 88, className: 'tcr-keeper-portrait' }),
          h(RibbonBow, { size: 30 }),
        ),
        h(
          'div',
          { className: 'tcr-keeper-copy' },
          h(
            'h3',
            { className: 'tcr-keeper-title', id: 'tcr-keeper-title' },
            h('span', { className: 'tcr-keeper-badge', 'aria-hidden': 'true' }, h(PixelCat, { size: 18 })),
            t('keeperTitle'),
            h('span', { className: 'tcr-keeper-title-star', 'aria-hidden': 'true' }, h(NightStarIcon, { size: 12 })),
          ),
          h('p', { className: 'tcr-keeper-text' }, t('keeperBody')),
          h('p', { className: 'tcr-keeper-credit' }, t('keeperCredit')),
        ),
        h(
          'div',
          { className: 'tcr-keeper-plush', 'aria-hidden': 'true' },
          h('span', { className: 'tcr-keeper-plush-ring' }),
          h(PixelCat, { size: 48 }),
        ),
      );
    }

    /**
     * The monochrome glyph in the shell navigation: a cat head with two ears
     * and cut-out eyes. Inherits the row color so the shell owns the active
     * state; `active` is intentionally ignored.
     * @param {{ size?: number }} props - slot-injected icon props.
     */
    function PanelIcon({ size = 20 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': 'true', style: { display: 'block' } },
        h('path', {
          fill: 'currentColor',
          fillRule: 'evenodd',
          d: 'M3.7 8.3 5.4 2.3l4.4 3a12.4 12.4 0 0 1 4.4 0l4.4-3 1.7 6c.6 1.5.9 3.1.9 4.5 0 4.7-3.7 7.8-8.4 8.1h-.8c-4.7-.3-8.4-3.4-8.4-8.1 0-1.4.3-3 .9-4.5Zm4.7 3.3a1.35 1.35 0 1 0 0-2.7 1.35 1.35 0 0 0 0 2.7Zm7.2 0a1.35 1.35 0 1 0 0-2.7 1.35 1.35 0 0 0 0 2.7Z',
        }),
        h('path', { fill: 'currentColor', d: 'm12 13.5.8 1.3h-1.6l.8-1.3Z' }),
      );
    }

    /* ---------------------------------------------------------------------
     * Primitives
     * ------------------------------------------------------------------- */

    /**
     * @param {object} props - tone, title, children.
     */
    function Alert({ tone = 'info', title, children }) {
      return h(
        'div',
        { className: 'tcr-alert', 'data-tone': tone },
        title ? h('p', { className: 'tcr-alert-title' }, title) : null,
        children ? h('div', { className: 'tcr-alert-body' }, children) : null,
      );
    }

    /**
     * @param {object} props - button props.
     */
    function Button({ variant = 'secondary', size, disabled = false, onClick, children, title, className, busy = false }) {
      const items = Array.isArray(children) ? children : [children];
      return h(
        'button',
        {
          type: 'button',
          className: `tcr-btn tcr-btn-${variant}${size ? ` tcr-btn-${size}` : ''}${className ? ` ${className}` : ''}`,
          disabled: disabled || busy,
          onClick,
          title,
          'aria-busy': busy ? 'true' : undefined,
        },
        ...items,
      );
    }

    /**
     * @param {object} props - icon-only button.
     */
    function IconButton({ label, onClick, disabled = false, children, title }) {
      return h(
        'button',
        { type: 'button', className: 'tcr-icon-btn', 'aria-label': label, title: title ?? label, disabled, onClick },
        children,
      );
    }

    /**
     * A copy control that confirms in place and reports the outcome upward so
     * the page can raise one shared notice.
     * @param {object} props - payload, labels and result callback.
     */
    function CopyButton({ text, t, onResult, label, className = 'tcr-btn tcr-btn-ghost tcr-btn-small', iconOnly = false }) {
      const [copied, setCopied] = useState(false);
      useEffect(() => {
        if (!copied) return undefined;
        const timer = setTimeout(() => setCopied(false), 1_600);
        return () => clearTimeout(timer);
      }, [copied]);
      const onClick = async () => {
        const ok = await copyText(text);
        setCopied(ok);
        onResult?.(ok ? t('copied') : t('copyFailed'), ok);
      };
      return h(
        'button',
        {
          type: 'button',
          className,
          onClick,
          title: label ?? t('copy'),
          'aria-label': label ?? t('copy'),
        },
        copied ? h(CheckIcon) : h(CopyIcon),
        iconOnly ? null : copied ? t('copied') : label ?? t('copy'),
      );
    }

    /**
     * @param {object} props - boolean preference as a real switch.
     */
    function Switch({ checked, disabled = false, label, onChange, innerRef }) {
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': checked ? 'true' : 'false',
          'aria-label': label,
          className: 'tcr-switch',
          disabled,
          onClick: () => onChange(!checked),
          ref: innerRef,
        },
        null,
      );
    }

    /**
     * @param {object} props - address matrix.
     */
    function QrCode({ matrix, t }) {
      const geometry = useMemo(() => (matrix ? qrGeometry(matrix) : null), [matrix]);
      if (!geometry) return null;
      return h(
        'div',
        { className: 'tcr-qr-plate' },
        h(
          'svg',
          {
            viewBox: geometry.viewBox,
            role: 'img',
            'aria-label': t('qrAlt'),
            shapeRendering: 'crispEdges',
            xmlns: 'http://www.w3.org/2000/svg',
          },
          h('rect', { width: '100%', height: '100%', fill: '#fff' }),
          h('path', { d: geometry.path, fill: '#000' }),
        ),
      );
    }

    /**
     * The tunnel as one drawing: a seated cat on the left, its tail becoming the
     * wire, and the client device on the right. The line carries the phase; the
     * labels name what each end is.
     * @param {{ phase?: string, t: Function }} props - live phase.
     */
    function TunnelLine({ phase, t }) {
      const state = phaseState(phase);
      const wirePaths = state === 'error'
        ? [
            'M0 32C44 32 72 29.8 128 29.8S212 34.2 276 32',
            'M324 32C388 29.8 424 34.2 472 34.2S556 32 600 32',
          ]
        : ['M0 32C40 32 58 29.8 98 29.8S156 34.2 196 34.2S254 30.2 288 32C322 33.8 364 29.8 404 29.8S462 34.2 502 34.2S560 32 600 32'];
      return h(
        'div',
        { className: 'tcr-wire-card', 'data-state': state },
        h(
          'div',
          { className: 'tcr-wire', 'data-state': state, 'aria-hidden': 'true' },
          h(
            'svg',
            { className: 'tcr-wire-cat', width: 46, height: 54, viewBox: '0 0 46 54', fill: 'none' },
            h('g', { fill: 'currentColor' },
              h('path', { d: 'M18 16.5 15.8 7.8 23.4 11.6Z' }),
              h('path', { d: 'M34 16.5 36.2 7.8 28.6 11.6Z' }),
              h('path', { d: 'M17.2 27.6c-3.1 4.1-4.8 9-4.8 13.7 0 2.5 1.7 4 4.2 4h18.8c2.5 0 4.2-1.5 4.2-4 0-4.7-1.7-9.6-4.8-13.7Z' }),
            ),
            h('g', { fill: 'var(--tcr-ribbon)', opacity: 0.92 },
              h('path', { d: 'M18.3 14.3 17 9.9l4.2 2.2Z' }),
              h('path', { d: 'M33.7 14.3 35 9.9l-4.2 2.2Z' }),
            ),
            h('circle', { cx: 26, cy: 21, r: 8.6, fill: 'currentColor', stroke: 'var(--tcr-paper)', strokeWidth: 2 }),
            h('circle', { cx: 22.8, cy: 20.4, r: 1.1, fill: 'var(--tcr-paper)' }),
            h('circle', { cx: 29.2, cy: 20.4, r: 1.1, fill: 'var(--tcr-paper)' }),
            h('rect', { x: 25.1, y: 22.2, width: 1.8, height: 1.1, rx: 0.4, fill: 'var(--tcr-ribbon)' }),
            h('circle', { cx: 26, cy: 29.5, r: 1.4, fill: 'var(--tcr-accent-fill)' }),
            h('path', { className: 'tcr-wire-path', d: 'M37 40.4c3.9 0 4.2-8.4 9-8.4' }),
          ),
          h(
            'div',
            { className: 'tcr-wire-seg' },
            h(
              'svg',
              { className: 'tcr-wire-svg', viewBox: '0 0 600 54', preserveAspectRatio: 'none' },
              ...wirePaths.reduce((acc, d, index) => {
                acc.push(h('path', { key: `g${index}`, className: 'tcr-wire-glow', d }));
                acc.push(h('path', { key: `p${index}`, className: 'tcr-wire-path', d }));
                return acc;
              }, []),
            ),
            h(
              'svg',
              { className: 'tcr-wire-beacon', width: 48, height: 22, viewBox: '0 0 48 22' },
              h('path', { d: 'M7.5 8 8.3 10.2 10.5 11 8.3 11.8 7.5 14 6.7 11.8 4.5 11 6.7 10.2Z', fill: 'var(--tcr-accent-fill)', opacity: 0.75 }),
              h('path', { d: 'M40.5 8 41.3 10.2 43.5 11 41.3 11.8 40.5 14 39.7 11.8 37.5 11 39.7 10.2Z', fill: 'var(--tcr-accent-fill)', opacity: 0.75 }),
              h('path', { d: 'M24 4.2 30.8 11 24 17.8 17.2 11Z', fill: 'var(--tcr-card)', stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round' }),
              state === 'error'
                ? h('path', { d: 'M21.8 8.8 26.2 13.2M26.2 8.8 21.8 13.2', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' })
                : h('circle', { cx: 24, cy: 11, r: 2.2, fill: 'currentColor' }),
            ),
          ),
          h(
            'svg',
            { className: 'tcr-wire-device', width: 36, height: 54, viewBox: '0 0 36 54', fill: 'none' },
            h('path', { className: 'tcr-wire-path', d: 'M0 32H6' }),
            h('rect', { x: 6, y: 23, width: 25, height: 17, rx: 3.5, fill: 'var(--tcr-card)', stroke: 'currentColor', strokeWidth: 1.7 }),
            h('path', { d: 'M9.5 27.5h18', stroke: 'currentColor', strokeWidth: 1, opacity: 0.32, strokeLinecap: 'round' }),
            h('circle', { className: 'tcr-wire-led', cx: 18.5, cy: 33.5, r: 2.2, fill: 'currentColor' }),
            h('path', { d: 'M13 40v3.5h11V40M10.5 43.5h16', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }),
          ),
        ),
        h(
          'div',
          { className: 'tcr-wire-labels', 'aria-hidden': 'true' },
          h('span', { className: 'tcr-wire-label-item' }, h('span', { className: 'tcr-wire-label-dot' }), t('wireLocal')),
          h('span', { className: 'tcr-wire-label-item' }, t('wireClient'), h('span', { className: 'tcr-wire-label-dot' })),
        ),
      );
    }

    /**
     * @param {object} props - field label, hint, panel-override marker.
     */
    function Field({ label, hint, isOverridden = false, inline = false, children, t }) {
      return h(
        'div',
        { className: 'tcr-field', 'data-inline': inline ? 'true' : 'false' },
        h(
          'div',
          { className: 'tcr-field-main' },
          h(
            'span',
            { className: 'tcr-field-label' },
            label,
            isOverridden ? h('span', { className: 'tcr-override-dot', title: t('overrideHint'), 'aria-hidden': 'true' }) : null,
          ),
          hint ? h('span', { className: 'tcr-field-hint' }, hint) : null,
        ),
        h('div', { className: 'tcr-field-control' }, children),
      );
    }

    /**
     * @param {object} props - toggle row.
     */
    function ToggleField({ label, hint, checked, onChange, disabled = false, isOverridden = false, t, innerRef }) {
      return h(
        Field,
        { label, hint, isOverridden, inline: true, t },
        h(Switch, { checked, disabled, label, onChange, innerRef }),
      );
    }

    /** @param {object} props - text input. */
    function TextInput({ value, onChange, placeholder, disabled = false, ariaLabel, type = 'text', min, max, step }) {
      return h('input', {
        className: `tcr-input${type === 'number' ? ' tcr-input-num' : ''}`,
        type,
        value: value ?? '',
        placeholder,
        disabled,
        min,
        max,
        step,
        'aria-label': ariaLabel,
        onChange: (event) => onChange(type === 'number' ? (event.target.value === '' ? 0 : Number(event.target.value)) : event.target.value),
      });
    }

    /** @param {object} props - select. */
    function Select({ value, onChange, options, ariaLabel, disabled = false }) {
      return h(
        'select',
        { className: 'tcr-select', value, disabled, 'aria-label': ariaLabel, onChange: (event) => onChange(event.target.value) },
        options.map(([optionValue, optionLabel]) => h('option', { key: optionValue, value: optionValue }, optionLabel)),
      );
    }

    /** @param {object} props - textarea. */
    function Textarea({ value, onChange, ariaLabel, placeholder, disabled = false }) {
      return h('textarea', {
        className: 'tcr-textarea',
        value,
        placeholder,
        disabled,
        'aria-label': ariaLabel,
        onChange: (event) => onChange(event.target.value),
      });
    }

    /**
     * @param {object} props - drawer summary and body.
     */
    function Drawer({ id, title, summary, isOverridden, open, onToggle, children, t }) {
      return h(
        'section',
        { className: 'tcr-drawer', 'data-open': open ? 'true' : 'false', 'data-testid': `drawer-${id}` },
        h(
          'button',
          {
            type: 'button',
            className: 'tcr-drawer-head',
            'aria-expanded': open ? 'true' : 'false',
            'aria-controls': `tcr-drawer-body-${id}`,
            onClick: onToggle,
          },
          h(
            'span',
            { className: 'tcr-drawer-title' },
            h('span', { className: 'tcr-drawer-icon', 'aria-hidden': 'true' }, h(DrawerIcon, { id })),
            title,
            isOverridden ? h('span', { className: 'tcr-override-dot', title: t('overrideHint'), 'aria-hidden': 'true' }) : null,
          ),
          h('span', { className: 'tcr-drawer-summary' }, summary),
          h('span', { className: 'tcr-drawer-hair', 'aria-hidden': 'true' }),
          h('span', { className: 'tcr-drawer-chevron' }, h(ChevronIcon)),
        ),
        open ? h('div', { className: 'tcr-drawer-body', id: `tcr-drawer-body-${id}` }, children) : null,
      );
    }

    /**
     * @param {object} props - one save scope.
     */
    function SaveBar({ dirty, busy, busyLabel, note, onSave, onReset, t }) {
      return h(
        'div',
        { className: 'tcr-savebar' },
        h(
          'span',
          { className: 'tcr-savebar-note', 'data-dirty': dirty ? 'true' : 'false' },
          dirty ? `${t('unsaved')}${note ? `；${note}` : ''}` : note ?? null,
        ),
        h(
          'div',
          { className: 'tcr-savebar-actions' },
          h(Button, { variant: 'ghost', disabled: !dirty || busy, onClick: onReset }, t('reset')),
          h(Button, { variant: 'primary', disabled: !dirty, busy, onClick: onSave }, busy ? busyLabel ?? t('saving') : t('save')),
        ),
      );
    }
    /* ---------------------------------------------------------------------
     * State
     * ------------------------------------------------------------------- */

    /** @returns {object} polling state and action helpers. */
    function useRemoteState() {
      const [snapshot, setSnapshot] = useState(null);
      const [error, setError] = useState(null);
      const [busy, setBusy] = useState(null);
      const [notice, setNotice] = useState(null);

      const reload = useCallback(async () => {
        try {
          const response = await fetch(API, {
            method: 'GET',
            headers: { accept: 'application/json' },
            cache: 'no-store',
            credentials: 'same-origin',
          });
          const data = await response.json().catch(() => null);
          if (!response.ok || !data?.ok) {
            throw new Error(data?.error?.message ?? `HTTP ${response.status}`);
          }
          setSnapshot(data);
          setError(null);
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure));
        }
      }, []);

      useEffect(() => {
        void reload();
        const timer = setInterval(() => {
          if (!document.hidden) void reload();
        }, 2_500);
        const onVisibility = () => {
          if (!document.hidden) void reload();
        };
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
          clearInterval(timer);
          document.removeEventListener('visibilitychange', onVisibility);
        };
      }, [reload]);

      const act = useCallback(
        async (action, extra, noticeKey) => {
          setBusy(action);
          setNotice(null);
          try {
            const response = await fetch(API, {
              method: 'POST',
              headers: { accept: 'application/json', 'content-type': 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify({ action, ...extra }),
            });
            const data = await response.json().catch(() => null);
            if (!response.ok || !data?.ok) {
              throw new Error(data?.error?.message ?? `HTTP ${response.status}`);
            }
            setSnapshot(data);
            if (noticeKey) setNotice({ kind: 'ok', key: noticeKey });
            return true;
          } catch (failure) {
            setNotice({ kind: 'error', text: failure instanceof Error ? failure.message : String(failure) });
            return false;
          } finally {
            setBusy(null);
            void reload();
          }
        },
        [reload],
      );

      return { snapshot, error, busy, notice, setNotice, act, reload };
    }

    /* ---------------------------------------------------------------------
     * Shared display components
     * ------------------------------------------------------------------- */

    /**
     * The three rooms as a line of stations. Arrow keys move between tabs so
     * the strip behaves like the tablist it claims to be.
     * @param {{ room: string, setRoom: Function, t: Function }} props - current room.
     */
    function RoomNav({ room, setRoom, t }) {
      const onKeyDown = (event) => {
        const index = ROOMS.findIndex((entry) => entry.id === room);
        let next = null;
        if (event.key === 'ArrowRight') next = ROOMS[(index + 1) % ROOMS.length];
        else if (event.key === 'ArrowLeft') next = ROOMS[(index + ROOMS.length - 1) % ROOMS.length];
        else if (event.key === 'Home') next = ROOMS[0];
        else if (event.key === 'End') next = ROOMS[ROOMS.length - 1];
        if (!next) return;
        event.preventDefault();
        setRoom(next.id);
        window.requestAnimationFrame(() => {
          const element = document.getElementById(`tcr-tab-${next.id}`);
          if (element) element.focus();
        });
      };
      return h(
        'nav',
        { className: 'tcr-nav', role: 'tablist', 'aria-label': t('roomsLabel'), onKeyDown },
        ROOMS.map((entry) =>
          h(
            'button',
            {
              key: entry.id,
              id: `tcr-tab-${entry.id}`,
              type: 'button',
              role: 'tab',
              'aria-selected': room === entry.id ? 'true' : 'false',
              'aria-controls': `tcr-room-${entry.id}`,
              tabIndex: room === entry.id ? 0 : -1,
              className: 'tcr-tab',
              onClick: () => setRoom(entry.id),
            },
            h('span', { className: 'tcr-tab-dot', 'aria-hidden': 'true' }),
            h('span', { className: 'tcr-tab-icon', 'aria-hidden': 'true' }, h(RoomIcon, { id: entry.id })),
            t(entry.nav),
          ),
        ),
      );
    }

    /** @param {{ notice: object, t: Function, onClose: Function }} props - inline notice. */
    function Notice({ notice, t, onClose }) {
      return h(
        'div',
        {
          className: 'tcr-notice',
          'data-kind': notice.kind === 'ok' ? 'ok' : 'error',
          role: 'status',
          'aria-live': 'polite',
        },
        h('span', { className: 'tcr-notice-text' }, notice.key ? t(notice.key) : notice.text),
        h(
          'button',
          { type: 'button', className: 'tcr-notice-close', 'aria-label': t('close'), onClick: onClose },
          h(CloseIcon),
        ),
      );
    }

    const BUSY_KEY = {
      start: 'busyStart',
      stop: 'busyStop',
      restart: 'busyRestart',
      rotate: 'busyRotate',
      settings: 'busySettings',
      devices: 'busyDevices',
      derpMap: 'busyRelay',
      install: 'busyInstall',
    };

    /**
     * Status, the tunnel drawing and the actions that act on the tunnel.
     * @param {object} props - snapshot, busy state and handlers.
     */
    function Hero({ snapshot, t, busy, act, rotateArmed, onArmRotate, onCancelRotate, onRotate }) {
      const tailcat = snapshot.tailcat ?? {};
      const phase = tailcat.phase ?? 'stopped';
      const state = phaseState(phase);
      const running = phase === 'online' || phase === 'starting' || phase === 'restarting';
      const anyBusy = Boolean(busy) || Boolean(snapshot.installer?.busy);
      const facts = [];
      const region = tailcat.region;
      if (phase === 'online') {
        if (region) facts.push(t('factViaRegion', { name: region.name, id: region.id }));
        const since = tailcat.onlineAt ? Date.parse(tailcat.onlineAt) : Number.NaN;
        const now = snapshot.now ? Date.parse(snapshot.now) : Date.now();
        if (Number.isFinite(since) && Number.isFinite(now)) {
          facts.push(t('factUptime', { duration: formatUptime(now - since, t) }));
        }
        if (facts.length === 0) facts.push(t('factOnline'));
      } else if (phase === 'error') {
        facts.push(t('factError'));
      } else if (phase === 'stopped') {
        facts.push(t('factStopped'));
      } else {
        facts.push(t('factWaiting'));
        if (region) facts.unshift(t('factViaRegion', { name: region.name, id: region.id }));
      }
      const hasPairing = Boolean(snapshot.pairing);
      return h(
        'section',
        { className: 'tcr-hero', 'data-state': state },
        h(
          'div',
          { className: 'tcr-phaserow' },
          h(
            'h3',
            { className: 'tcr-phase', role: 'status', 'aria-live': 'polite' },
            h('span', { className: 'tcr-phase-dot', 'aria-hidden': 'true' }),
            t(PHASE_KEY[phase] ?? 'statusUnknown'),
          ),
          h('span', { className: 'tcr-fact' }, facts.join('，')),
          snapshot.settings?.hybrid ? h('span', { className: 'tcr-pqchip' }, h(LatticeIcon, { size: 12 }), t('pqOnChip')) : null,
          h(
            'div',
            { className: 'tcr-hero-actions' },
            running
              ? h(
                  Button,
                  { disabled: anyBusy, onClick: () => void act('stop', {}, 'noticeStopped') },
                  h(StopIcon),
                  t('stop'),
                )
              : h(
                  Button,
                  { variant: 'primary', disabled: anyBusy, onClick: () => void act('start', {}, 'noticeStarted') },
                  h(PlayIcon),
                  t('start'),
                ),
            running
              ? h(Button, { disabled: anyBusy, onClick: () => void act('restart', {}, 'noticeRestarted') }, h(RestartIcon), t('restart'))
              : null,
            hasPairing
              ? rotateArmed
                ? h(
                    Button,
                    { variant: 'danger', disabled: anyBusy, onClick: () => void onRotate() },
                    h(RotateIcon),
                    t('rotateArm'),
                  )
                : h(
                    Button,
                    { variant: 'ghost', disabled: anyBusy, onClick: onArmRotate },
                    h(RotateIcon),
                    t('rotate'),
                  )
              : null,
            rotateArmed
              ? h(Button, { variant: 'ghost', onClick: onCancelRotate }, t('cancel'))
              : null,
          ),
        ),
        h(TunnelLine, { phase, t }),
        rotateArmed ? h('p', { className: 'tcr-hero-hint' }, t('rotateHint')) : null,
        busy ? h('p', { className: 'tcr-hint', role: 'status', 'aria-live': 'polite' }, t(BUSY_KEY[busy] ?? 'loading')) : null,
      );
    }

    /**
     * The pairing ticket: the address is a credential, so it gets a real ticket
     * rather than a text field. The stub carries the seal, the port number and
     * the QR switch.
     * @param {object} props - snapshot, visibility state and copy reporter.
     */
    function Ticket({ snapshot, t, showAddress, setShowAddress, showQr, setShowQr, report }) {
      const pairing = snapshot.pairing;
      const relay = snapshot.relay ?? {};
      const settings = snapshot.settings ?? {};
      const stub = (portText) =>
        h(
          'div',
          { className: 'tcr-ticket-side' },
          h(
            'div',
            { className: 'tcr-ticket-side-top' },
            h(
              'span',
              { className: 'tcr-seal' },
              h('span', { className: 'tcr-seal-ring', 'aria-hidden': 'true' }),
              h('img', { className: 'tcr-seal-img', src: KEEPER_PORTRAIT, alt: '', width: 50, height: 50, decoding: 'async' }),
              h(RibbonBow, { size: 22 }),
            ),
            h(
              'div',
              { className: 'tcr-ticket-side-meta' },
              h(
                'span',
                { className: 'tcr-ticket-wordrow', 'aria-hidden': 'true' },
                h('span', { className: 'tcr-ticket-worddot' }),
                h('span', { className: 'tcr-ticket-word' }, t('ticketSealWord')),
                h('span', { className: 'tcr-ticket-worddot' }),
              ),
              h('span', { className: 'tcr-ticket-number' }, portText),
              h('span', { className: 'tcr-ticket-dots', 'aria-hidden': 'true' }, h(DotMatrixIcon, { size: 14 })),
            ),
          ),
          h('span', { className: 'tcr-barcode', 'aria-hidden': 'true' }),
        );
      if (!pairing) {
        return h(
          'section',
          { className: 'tcr-ticket is-empty', 'data-testid': 'ticket', 'aria-label': t('ticketKicker') },
          h(
            'div',
            { className: 'tcr-ticket-empty' },
            h(
              'div',
              { className: 'tcr-ticket-head' },
              h(
                'div',
                { className: 'tcr-ticket-title-group' },
                h('span', { className: 'tcr-ticket-star', 'aria-hidden': 'true' }, h(NightStarIcon, { size: 13 })),
                h('p', { className: 'tcr-ticket-kicker' }, t('ticketKicker')),
              ),
              h(TicketConstellation),
            ),
            h('p', { className: 'tcr-ticket-empty-title' }, t('ticketEmpty')),
            tailcatWaiting(snapshot) ? h('p', { className: 'tcr-ticket-empty-body' }, t('ticketWaiting')) : null,
          ),
          stub('#—'),
        );
      }
      const localUrl = `http://127.0.0.1:${pairing.localPort}/`;
      const nearest = relay.needsClientMap && relay.clientEnv ? relay.clientEnv : '';
      return h(
        'div',
        null,
        h(
          'section',
          { className: 'tcr-ticket', 'data-testid': 'ticket', 'aria-label': t('ticketKicker') },
          h(
            'div',
            { className: 'tcr-ticket-main' },
            h(
              'div',
              { className: 'tcr-ticket-head' },
              h(
                'div',
                { className: 'tcr-ticket-title-group' },
                h('span', { className: 'tcr-ticket-star', 'aria-hidden': 'true' }, h(NightStarIcon, { size: 13 })),
                h('p', { className: 'tcr-ticket-kicker' }, t('ticketKicker')),
              ),
              h(TicketConstellation),
            ),
            h('span', { className: 'tcr-ticket-label' }, t('addressLabel')),
            h(
              'div',
              { className: 'tcr-ticket-well' },
              h(
                'div',
                { className: 'tcr-ticket-row' },
                h('span', { className: 'tcr-ticket-address' }, showAddress ? pairing.address : ADDRESS_MASK),
                h(
                  'div',
                  { className: 'tcr-ticket-tools' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tcr-ticket-btn',
                      onClick: () => setShowAddress((current) => !current),
                    },
                    h(EyeIcon, { off: showAddress }),
                    showAddress ? t('hideAddress') : t('showAddress'),
                  ),
                  h(CopyButton, {
                    text: pairing.address,
                    t,
                    onResult: report,
                    className: 'tcr-ticket-btn',
                  }),
                ),
              ),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'tcr-qr-toggle',
                'aria-expanded': showQr ? 'true' : 'false',
                'aria-controls': 'tcr-ticket-qr',
                onClick: () => setShowQr((current) => !current),
              },
              h(QrIcon),
              h('span', { className: 'tcr-qr-toggle-text' }, showQr ? t('qrToggleHide') : t('qrToggleShow')),
              h(ChevronIcon),
            ),
            showQr
              ? h(
                  'div',
                  { className: 'tcr-ticket-qr', id: 'tcr-ticket-qr' },
                  pairing.qr ? h(QrCode, { matrix: pairing.qr, t }) : h('p', { className: 'tcr-ticket-note' }, t('qrUnavailable')),
                  h(
                    'div',
                    { className: 'tcr-qr-copy' },
                    h('p', { className: 'tcr-qr-caption' }, t('qrEasyDsh')),
                    h(
                      'p',
                      { className: 'tcr-qr-note' },
                      relay.custom && relay.needsClientMap ? t('qrCustomMapHint') : t('qrHint'),
                      relay.needsClientMap && relay.clientEnv ? h('br', null) : null,
                      relay.needsClientMap && relay.clientEnv ? h('code', null, relay.clientEnv) : null,
                    ),
                  ),
                )
              : null,
            h('div', { className: 'tcr-ticket-rule' }),
            h('span', { className: 'tcr-ticket-label' }, t('commandLabel')),
            pairing.command
              ? h(
                  'div',
                  { className: 'tcr-ticket-code tcr-ticket-cmd' },
                  h('code', null, pairing.command),
                  h(CopyButton, { text: pairing.command, t, onResult: report, className: 'tcr-ticket-btn', iconOnly: true }),
                )
              : h('p', { className: 'tcr-ticket-note' }, t('ticketEmpty')),
            h('div', { className: 'tcr-ticket-rule' }),
            h('span', { className: 'tcr-ticket-label' }, t('localLabel')),
            h(
              'div',
              { className: 'tcr-ticket-code' },
              h('code', null, localUrl),
              h(CopyButton, { text: localUrl, t, onResult: report, className: 'tcr-ticket-btn', iconOnly: true }),
              h(
                'a',
                {
                  className: 'tcr-ticket-btn',
                  href: localUrl,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  style: { textDecoration: 'none' },
                },
                t('openLocal'),
                h(ExternalIcon, { size: 11 }),
              ),
            ),
            h('p', { className: 'tcr-ticket-note' }, t('manualHint')),
            nearest
              ? h(
                  'p',
                  { className: 'tcr-ticket-note' },
                  t('ticketClientMap'),
                  ' ',
                  h('code', null, nearest),
                )
              : null,
          ),
          stub(`#${pairing.port ?? '—'}`),
        ),
        h('p', { className: 'tcr-ticket-foot' }, t('addressCredentialHint')),
        showAddress ? null : h('p', { className: 'tcr-ticket-foot' }, t('addressHiddenHint')),
        settings.addressMode === 'ephemeral' ? h('p', { className: 'tcr-ticket-foot' }, t('ticketEphemeral')) : null,
      );
    }

    /**
     * @param {object} snapshot - current read model.
     * @returns {boolean} whether tailcat is still bringing the address up.
     */
    function tailcatWaiting(snapshot) {
      const phase = snapshot.tailcat?.phase;
      return phase === 'starting' || phase === 'restarting';
    }

    /**
     * @param {{ t: Function, onEnable: Function }} props - call to action.
     */
    function PqCallout({ t, onEnable }) {
      return h(
        'section',
        { className: 'tcr-pq', 'data-testid': 'pq-warning' },
        h(PqWatermark),
        h('span', { className: 'tcr-pq-icon' }, h(LatticeIcon)),
        h(
          'div',
          { className: 'tcr-pq-main' },
          h('h3', { className: 'tcr-pq-title' }, t('pqTitle')),
          h('p', { className: 'tcr-pq-body' }, t('pqBody')),
          h(
            'div',
            { className: 'tcr-pq-actions' },
            h(Button, { variant: 'pq', onClick: onEnable }, t('pqAction')),
          ),
        ),
      );
    }

    /**
     * The three ordered client steps. Easy DSH is the recommended client, so the
     * steps describe its path; the manual tailcat forward stays on the ticket.
     * @param {{ enforced: boolean, t: Function }} props - allow-list state.
     */
    function Steps({ enforced, t }) {
      const step = (number, title, body, extra) =>
        h(
          'div',
          { className: 'tcr-step' },
          h('span', { className: 'tcr-step-index', 'aria-hidden': 'true' }, `0${number}`),
          h('span', { className: 'tcr-step-num' }, String(number)),
          h('span', { className: 'tcr-step-title' }, title),
          h('span', { className: 'tcr-step-body' }, body),
          extra ?? null,
        );
      return h(
        'section',
        { style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
        h(
          'div',
          { className: 'tcr-steps-head' },
          h('span', { className: 'tcr-steps-star', 'aria-hidden': 'true' }, h(NightStarIcon, { size: 13 })),
          h('h3', { className: 'tcr-section-title' }, t('stepTitle')),
          h('span', { className: 'tcr-steps-rule', 'aria-hidden': 'true' }),
        ),
        h(
          'div',
          { className: 'tcr-steps' },
          step(
            1,
            t('step1Title'),
            t('step1Body'),
            h(
              'a',
              {
                className: 'tcr-step-link',
                href: 'https://github.com/ds-hu/easy-dsh/releases',
                target: '_blank',
                rel: 'noopener noreferrer',
              },
              t('step1Link'),
              h(ExternalIcon),
            ),
          ),
          step(
            2,
            t('step2Title'),
            t('step2Body'),
            enforced ? h('span', { className: 'tcr-step-warn' }, t('step2Whitelist')) : null,
          ),
          step(3, t('step3Title'), t('step3Body')),
        ),
      );
    }

    /**
     * @param {object} props - read-only facts.
     */
    function Facts({ items }) {
      return h(
        'dl',
        { className: 'tcr-facts' },
        items.map((entry, index) =>
          h(
            'div',
            { className: 'tcr-fact', key: index },
            h('dt', null, entry.label),
            h('dd', { className: entry.mono ? 'tcr-mono' : undefined }, entry.value),
          ),
        ),
      );
    }

    /**
     * The managed installer, reused by the diagnostics room and the missing
     * binary banner on the overview.
     * @param {object} props - snapshot and action helper.
     */
    function InstallPanel({ snapshot, t, busy, act }) {
      const installer = snapshot.installer ?? {};
      const system = installer.system;
      const systemFound = system?.status === 'found';
      const systemCompatible = system?.compatible !== false;
      const configOverride = snapshot.config?.binaryPath !== 'tailcat';
      const installerBusy = busy === 'install' || Boolean(installer.busy);
      const progress = installer.progress;
      const percent = progress && Number.isFinite(progress.percent) ? progress.percent : null;
      const phaseText = !progress
        ? null
        : progress.phase === 'checksums'
          ? t('installPhaseChecksums')
          : progress.phase === 'verifying'
            ? t('installPhaseVerify')
            : progress.phase === 'extracting'
              ? t('installPhaseExtract')
              : progress.phase === 'installing'
                ? t('installPhaseInstall')
                : progress.phase === 'homebrew'
                  ? t('installPhaseHomebrew')
                  : t('installPhaseDownload');
      const programLabel =
        systemFound && systemCompatible
          ? t('installDetected')
          : !systemFound && system?.status === 'missing'
            ? t('installMissingTitle')
            : t('installChecking');
      const isMissing = !systemFound && system?.status === 'missing';
      return h(
        'section',
        { className: 'tcr-install', 'data-testid': 'install-panel', 'data-missing': isMissing ? 'true' : 'false' },
        h(
          'div',
          { className: 'tcr-install-head' },
          h(
            'div',
            { className: 'tcr-install-title-wrap' },
            h('span', { className: 'tcr-panel-icon', 'aria-hidden': 'true' }, h(DiagIcon, { id: 'program' })),
            h('h3', { className: 'tcr-install-title' }, t('diagProgram')),
          ),
          systemFound
            ? h('p', { className: 'tcr-install-body' }, t('installDetectedBody', { version: system.version ?? t('unknown'), path: system.path ?? '' }))
            : null,
        ),
        h(
          'p',
          { className: 'tcr-install-status' },
          h('span', { className: 'tcr-install-dot', 'aria-hidden': 'true' }),
          programLabel,
        ),
        configOverride ? h(Alert, { tone: 'warn' }, t('installConfigOverride', { path: snapshot.config?.binaryPath })) : null,
        installer.error ? h(Alert, { tone: 'danger', title: t('installFailed') }, h('span', { className: 'tcr-mono' }, installer.error)) : null,
        installerBusy && progress
          ? h(
              'div',
              null,
              h(
                'p',
                { className: 'tcr-install-body' },
                phaseText,
                progress.phase === 'downloading' && progress.total > 0
                  ? ` ${t('installProgress', { percent, received: formatBytes(progress.received), total: formatBytes(progress.total) })}`
                  : progress.phase === 'downloading' && progress.received > 0
                    ? ` ${t('installProgressUnknown', { received: formatBytes(progress.received) })}`
                    : null,
              ),
              percent !== null ? h('div', { className: 'tcr-progress' }, h('div', { className: 'tcr-progress-bar', style: { width: `${percent}%` } })) : null,
            )
          : null,
        !installer.supported ? h(Alert, { tone: 'warn' }, t('installUnsupported', { platform: installer.platform ?? 'unknown', arch: installer.arch ?? 'unknown' })) : null,
        h(
          'p',
          { className: 'tcr-install-body' },
          installer.method === 'brew'
            ? t('installMethodBrew', { command: installer.command })
            : t('installMethodDownload', { asset: installer.asset ?? 'tailcat' }),
        ),
        h(
          'div',
          { className: 'tcr-actions' },
          (!systemFound || !systemCompatible) && installer.supported && !configOverride
            ? h(
                Button,
                { variant: 'primary', disabled: installerBusy, onClick: () => void act('install', {}, 'noticeInstalled') },
                installerBusy ? t('installBusy') : installer.installed ? t('installReinstall') : t('installButton'),
              )
            : null,
          h(Button, { variant: 'ghost', disabled: installerBusy, onClick: () => void act('restart', {}, 'noticeRestarted') }, t('installRecheck')),
          installer.manualUrl
            ? h(
                'a',
                {
                  className: 'tcr-btn tcr-btn-ghost',
                  href: installer.manualUrl,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  style: { textDecoration: 'none' },
                },
                t('installManual'),
              )
            : null,
        ),
        installer.installed && installer.binaryPath
          ? h('p', { className: 'tcr-install-body' }, t('installManagedNote', { path: installer.binaryPath }))
          : null,
      );
    }

    /**
     * @param {{ tailcat: object, t: Function }} props - recent connection rows.
     */
    function Connections({ tailcat, t }) {
      const recent = (tailcat.recent ?? []).slice(0, 8);
      if (recent.length === 0) return h('p', { className: 'tcr-recent-empty' }, t('recentEmpty'));
      return h(
        'div',
        { className: 'tcr-recent' },
        h(
          'div',
          { className: 'tcr-recent-row tcr-recent-head', 'aria-hidden': 'true' },
          h('span', null, t('recentTime')),
          h('span', null, t('recentPeer')),
          h('span', null, t('recentPort')),
          h('span', null, t('recentVia')),
          h('span', null, t('recentDuration')),
        ),
        recent.map((entry, index) =>
          h(
            'div',
            { className: 'tcr-recent-row', key: `${entry.at ?? ''}-${index}` },
            h('span', null, formatClock(entry.at)),
            h('span', { className: 'tcr-mono', title: entry.peer ?? entry.reason ?? '' }, entry.peer ?? t('unknown')),
            h('span', null, entry.port ?? '—'),
            h('span', null, entry.via ?? entry.reason ?? '—'),
            h('span', null, formatDuration(entry.durationMs)),
          ),
        ),
      );
    }

    /* ---------------------------------------------------------------------
     * Section
     * ------------------------------------------------------------------- */

    /**
     * The remote-access console: one page with three rooms. The overview answers
     * "can a client get in, and how?"; settings owns the tailcat switches in
     * drawers; diagnostics keeps the facts and history out of the way.
     * @param {{ t: Function, initialPage?: string }} props - slot props.
     */
    function RemoteSection({ t, initialPage = 'overview' }) {
      const { snapshot, error, busy, notice, setNotice, act, reload } = useRemoteState();
      const [room, setRoom] = useState(initialPage === 'settings' || initialPage === 'diagnostics' ? initialPage : 'overview');
      const [openDrawers, setOpenDrawers] = useState({});
      const [showQr, setShowQr] = useState(false);
      const [showAddress, setShowAddress] = useState(false);
      const [rotateArmed, setRotateArmed] = useState(false);
      const [draft, setDraft] = useState(null);
      const [dirty, setDirty] = useState({});
      const [extraRows, setExtraRows] = useState([]);
      const [extraDirty, setExtraDirty] = useState(false);
      const [devicesDraft, setDevicesDraft] = useState('');
      const [devicesDirty, setDevicesDirty] = useState(false);
      const [relayDraft, setRelayDraft] = useState('');
      const [relayDirty, setRelayDirty] = useState(false);
      const [localNotice, setLocalNotice] = useState(null);
      const [pqFocus, setPqFocus] = useState(false);
      const hybridRef = useRef(null);
      const pskRef = useRef(null);

      const displayedNotice = localNotice ?? notice;

      useEffect(() => {
        if (!displayedNotice) return undefined;
        const timer = setTimeout(() => {
          setLocalNotice(null);
          setNotice(null);
        }, 6_000);
        return () => clearTimeout(timer);
      }, [displayedNotice, setNotice]);

      useEffect(() => {
        if (!rotateArmed) return undefined;
        const timer = setTimeout(() => setRotateArmed(false), 8_000);
        return () => clearTimeout(timer);
      }, [rotateArmed]);

      useEffect(() => {
        if (!snapshot?.settings) return;
        if (Object.keys(dirty).some((key) => dirty[key])) return;
        setDraft({ ...snapshot.settings });
      }, [snapshot, dirty]);

      useEffect(() => {
        if (!snapshot?.settings || extraDirty) return;
        setExtraRows(splitExtraTargets(snapshot.settings.extraTargets ?? []));
      }, [snapshot, extraDirty]);

      useEffect(() => {
        if (!snapshot || devicesDirty) return;
        setDevicesDraft((snapshot.devices?.allow ?? []).join('\n'));
      }, [snapshot, devicesDirty]);

      useEffect(() => {
        if (!snapshot || relayDirty) return;
        setRelayDraft(snapshot.relay?.mapUrl ?? '');
      }, [snapshot, relayDirty]);

      const settings = draft ?? snapshot?.settings ?? {};
      const sources = settings.sources ?? {};
      const tailcat = snapshot?.tailcat ?? {};
      const phase = tailcat.phase ?? 'stopped';
      const relay = {
        mapUrl: snapshot?.relay?.mapUrl ?? '',
        custom: snapshot?.relay?.custom === true || (snapshot?.relay?.mapUrl ?? '') !== '',
        source: snapshot?.relay?.source ?? 'default',
        insecure: snapshot?.relay?.insecure === true,
        fullAddress: snapshot?.relay?.fullAddress === true,
        needsClientMap: snapshot?.relay?.needsClientMap === true,
        clientEnv:
          snapshot?.relay?.clientEnv ??
          ((snapshot?.relay?.mapUrl ?? '') === '' || snapshot?.relay?.fullAddress === true
            ? ''
            : `TAILCAT_DERPMAP_URL=${snapshot.relay.mapUrl}`),
      };
      const anyBusy = Boolean(busy) || Boolean(snapshot?.installer?.busy);
      const binaryMissing = tailcat.binary?.resolved === null && phase === 'error';
      const desktop = snapshot?.surface?.profile === 'desktop';

      useEffect(() => {
        if (!pqFocus || !openDrawers.access) return undefined;
        const timer = setTimeout(() => {
          const target = settings.psk ? hybridRef.current : pskRef.current;
          if (target) target.focus();
          setPqFocus(false);
        }, 80);
        return () => clearTimeout(timer);
      }, [pqFocus, openDrawers.access, settings.psk]);

      const report = (text, ok) => setLocalNotice({ kind: ok ? 'ok' : 'error', text });

      const setSetting = (key, value) => {
        setDraft((current) => ({ ...(current ?? snapshot.settings), [key]: value }));
        setDirty((current) => ({ ...current, [key]: true }));
      };

      const clearDirty = (keys) => {
        setDirty((current) => {
          const next = { ...current };
          for (const key of keys) delete next[key];
          return next;
        });
      };

      const resetDrawer = (drawerId) => {
        const drawer = DRAWERS.find((entry) => entry.id === drawerId);
        const keys = drawer ? drawer.fields : [];
        const next = { ...(draft ?? snapshot.settings) };
        for (const key of keys) next[key] = snapshot.settings?.[key];
        setDraft(next);
        clearDirty(keys);
        if (drawerId === 'tunnel') {
          setExtraRows(splitExtraTargets(snapshot.settings?.extraTargets ?? []));
          setExtraDirty(false);
        }
      };

      const setExtraRow = (index, key, value) => {
        setExtraRows((current) => current.map((row, rowIndex) => (rowIndex === index ? { ...row, [key]: value } : row)));
        setExtraDirty(true);
      };

      const serializeExtraRows = () =>
        extraRows
          .map((row) => ({ virtual: row.virtual.trim(), target: row.target.trim() }))
          .filter((row) => row.virtual !== '' || row.target !== '')
          .map((row) => `${row.virtual}:${row.target}`);

      const completeExtraRows = () =>
        extraRows.map((row) => ({ virtual: row.virtual.trim(), target: row.target.trim() })).filter((row) => row.virtual !== '' || row.target !== '');

      const saveDrawer = async (drawerId) => {
        const drawer = DRAWERS.find((entry) => entry.id === drawerId);
        if (!drawer) return;
        const keys = drawer.fields.filter((key) => dirty[key]);
        const patch = {};
        for (const key of keys) patch[key] = settings[key];
        if (drawerId === 'tunnel' && extraDirty) {
          const rows = completeExtraRows();
          if (rows.some((row) => row.virtual === '' || row.target === '')) {
            report(t('extraIncomplete'), false);
            return;
          }
          patch.extraTargets = serializeExtraRows();
        }
        if (Object.keys(patch).length === 0) return;
        if (patch.extraTargets) {
          const seen = new Set([String(snapshot.config?.port ?? '')]);
          for (const target of patch.extraTargets) {
            const split = target.indexOf(':');
            const virtual = split > 0 ? target.slice(0, split) : '';
            if (!virtual || seen.has(virtual)) {
              report(t('extraPortConflict'), false);
              return;
            }
            seen.add(virtual);
          }
        }
        if ((patch.hybrid ?? settings.hybrid) === true && (patch.psk ?? settings.psk) === false) {
          report(t('hybridNeedsPsk'), false);
          return;
        }
        const ok = await act('settings', { settings: patch }, 'noticeSettingsSaved');
        if (ok) {
          clearDirty(keys);
          if (drawerId === 'tunnel') setExtraDirty(false);
        }
      };

      const saveDevices = async () => {
        const allow = devicesDraft
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.length > 0 && !line.startsWith('#'));
        const ok = await act('devices', { allow }, 'noticeDevicesSaved');
        if (ok) setDevicesDirty(false);
      };

      const saveRelay = async () => {
        const ok = await act('derpMap', { derpMapUrl: relayDraft.trim() }, 'noticeRelaySaved');
        if (ok) setRelayDirty(false);
      };

      const rotate = async () => {
        setRotateArmed(false);
        const region = {};
        if (dirty.regionMode) region.regionMode = settings.regionMode;
        if (dirty.regionValue) region.regionValue = settings.regionValue;
        const ok = await act('rotate', Object.keys(region).length > 0 ? { region } : {}, 'noticeRotated');
        if (ok) clearDirty(['regionMode', 'regionValue']);
      };

      const setSidebarEntry = async (next) => {
        await act('sidebar', { sidebarEntry: next }, next ? 'noticeSidebarOn' : 'noticeSidebarOff');
      };

      const openPqSettings = () => {
        setRoom('settings');
        setOpenDrawers((current) => ({ ...current, access: true }));
        setPqFocus(true);
      };

      const dirtyKeysFor = (drawerId) => (DRAWERS.find((entry) => entry.id === drawerId)?.fields ?? []).filter((key) => dirty[key]);
      const isDirty = (drawerId) => dirtyKeysFor(drawerId).length > 0 || (drawerId === 'tunnel' && extraDirty);
      const isOverridden = (drawerId) => {
        const drawer = DRAWERS.find((entry) => entry.id === drawerId);
        return Boolean(drawer) && (drawer.fields.some((key) => overridden(sources, key)) || (drawerId === 'tunnel' && overridden(sources, 'extraTargets')));
      };

      /**
       * The impact note explains what a save does, not which fields changed.
       * @param {string} drawerId - drawer.
       * @param {string[]} keys - currently dirty setting keys.
       * @returns {string} one sentence.
       */
      const impactFor = (drawerId, keys) => {
        if (drawerId === 'relay') return t('saveMapHint');
        if (keys.some((key) => ADDRESS_SETTING_KEYS.has(key))) return t('saveAddressHint');
        if (keys.some((key) => RESTART_SETTING_KEYS.has(key))) return t('saveRestartHint');
        if (keys.includes('regionMode') || keys.includes('regionValue')) return t('saveRegionHint');
        return t('saveImmediateHint');
      };

      const drawerToggle = (drawerId) => setOpenDrawers((current) => ({ ...current, [drawerId]: !current[drawerId] }));

      const summary = {
        tunnel:
          (settings.addressMode === 'ephemeral'
            ? t('summaryTunnelEphemeral', { port: snapshot?.config?.port ?? '' })
            : t('summaryTunnelStable', { keyName: settings.keyName ?? '', port: snapshot?.config?.port ?? '' })) +
          ((settings.extraTargets ?? []).length > 0 ? t('summaryExtra', { count: settings.extraTargets.length }) : ''),
        relay: relay.custom ? t('summaryRelayCustom') : t('summaryRelayOfficial'),
        address: [
          settings.fullAddress ? t('summaryFullAddress') : t('summaryShortAddress'),
          settings.regionMode === 'auto' || !settings.regionMode
            ? t('summaryRegionAuto')
            : t('summaryRegionValue', { value: settings.regionValue || settings.regionMode }),
        ].join('，'),
        access: [
          (snapshot?.devices?.count ?? 0) > 0
            ? t('summaryAccessDevices', { count: snapshot.devices.count })
            : t('summaryAccessOpen'),
          settings.psk ? t('summaryPskOn') : t('summaryPskOff'),
          settings.hybrid ? t('summaryPqOn') : t('summaryPqOff'),
        ].join('，'),
        automation: [
          settings.autoStart ? t('summaryAutoStart') : t('summaryManualStart'),
          settings.restartEnabled ? t('summaryAutoRestart') : t('summaryNoRestart'),
        ].join('，'),
      };

      const drawerBody = (drawerId) => {
        if (drawerId === 'tunnel') {
          const keys = dirtyKeysFor('tunnel');
          return h(
            'div',
            null,
            h(
              Field,
              {
                label: t('fieldAddressMode'),
                hint: t('fieldAddressModeHint'),
                isOverridden: overridden(sources, 'addressMode'),
                t,
              },
              h(Select, {
                value: settings.addressMode ?? 'stable',
                ariaLabel: t('fieldAddressMode'),
                options: [
                  ['stable', t('modeStable')],
                  ['ephemeral', t('modeEphemeral')],
                ],
                onChange: (value) => setSetting('addressMode', value),
              }),
            ),
            h(
              Field,
              {
                label: t('fieldKeyName'),
                hint: t('fieldKeyNameHint'),
                isOverridden: overridden(sources, 'keyName'),
                t,
              },
              h(TextInput, {
                value: settings.keyName ?? '',
                ariaLabel: t('fieldKeyName'),
                disabled: settings.addressMode === 'ephemeral',
                onChange: (value) => setSetting('keyName', value),
              }),
            ),
            h(
              Field,
              {
                label: t('fieldVirtualPort'),
                hint: t('fieldVirtualPortHint'),
                t,
              },
              h('span', { className: 'tcr-mono' }, String(snapshot?.config?.port ?? '')),
            ),
            h(
              'div',
              { className: 'tcr-block' },
              h(
                'span',
                { className: 'tcr-field-label' },
                t('fieldExtraTargets'),
                overridden(sources, 'extraTargets')
                  ? h('span', { className: 'tcr-override-dot', title: t('overrideHint'), 'aria-hidden': 'true' })
                  : null,
              ),
              h('span', { className: 'tcr-field-hint' }, t('fieldExtraTargetsHint')),
              h(Alert, { tone: 'warn' }, t('extraWarning')),
              h(
                'div',
                { className: 'tcr-extra' },
                extraRows.length === 0 ? h('p', { className: 'tcr-extra-empty' }, t('extraEmpty')) : null,
                extraRows.map((row, index) =>
                  h(
                    'div',
                    { className: 'tcr-extra-row', key: `extra-${index}` },
                    h(TextInput, {
                      value: row.virtual,
                      placeholder: t('extraVirtual'),
                      ariaLabel: t('extraVirtual'),
                      onChange: (value) => setExtraRow(index, 'virtual', value),
                    }),
                    h(TextInput, {
                      value: row.target,
                      placeholder: t('extraTarget'),
                      ariaLabel: t('extraTarget'),
                      onChange: (value) => setExtraRow(index, 'target', value),
                    }),
                    h(
                      IconButton,
                      {
                        label: t('extraRemove'),
                        onClick: () => {
                          setExtraRows((current) => current.filter((_, rowIndex) => rowIndex !== index));
                          setExtraDirty(true);
                        },
                      },
                      h(TrashIcon),
                    ),
                  ),
                ),
                h(
                  Button,
                  {
                    className: 'tcr-btn-small',
                    onClick: () => {
                      setExtraRows((current) => [...current, { virtual: '', target: '' }]);
                      setExtraDirty(true);
                    },
                  },
                  h(PlusIcon),
                  t('extraAdd'),
                ),
              ),
            ),
            h(SaveBar, {
              dirty: isDirty('tunnel'),
              busy: busy === 'settings',
              note: impactFor('tunnel', isDirty('tunnel') ? [...keys, ...(extraDirty ? ['extraTargets'] : [])] : ['addressMode', 'keyName']),
              onSave: () => void saveDrawer('tunnel'),
              onReset: () => resetDrawer('tunnel'),
              t,
            }),
          );
        }
        if (drawerId === 'relay') {
          return h(
            'div',
            null,
            h(
              Field,
              { label: t('relayLabel'), hint: t('relayHint'), t },
              h(TextInput, {
                value: relayDraft,
                placeholder: t('relayPlaceholder'),
                ariaLabel: t('relayLabel'),
                onChange: (value) => {
                  setRelayDraft(value);
                  setRelayDirty(true);
                },
              }),
            ),
            relay.source === 'config' ? h('p', { className: 'tcr-hint' }, t('relaySourceConfig')) : null,
            relay.insecure ? h(Alert, { tone: 'warn' }, t('relayInsecure')) : null,
            relay.needsClientMap && relay.clientEnv
              ? h(
                  'div',
                  { className: 'tcr-block' },
                  h('span', { className: 'tcr-field-label' }, t('relayClientLabel')),
                  h(
                    'div',
                    { className: 'tcr-code' },
                    h('code', null, relay.clientEnv),
                    h(CopyButton, { text: relay.clientEnv, t, onResult: report, className: 'tcr-btn tcr-btn-ghost tcr-btn-small', iconOnly: true }),
                  ),
                  h('span', { className: 'tcr-field-hint' }, t('relayClientHint')),
                )
              : null,
            h(
              'div',
              { className: 'tcr-actions' },
              h(
                Button,
                {
                  variant: 'primary',
                  disabled: !relayDirty || anyBusy,
                  busy: busy === 'derpMap',
                  onClick: () => void saveRelay(),
                },
                busy === 'derpMap' ? t('busyRelay') : t('relaySave'),
              ),
              h(
                Button,
                {
                  variant: 'ghost',
                  disabled: !relayDirty || busy === 'derpMap',
                  onClick: () => {
                    setRelayDraft(relay.mapUrl);
                    setRelayDirty(false);
                  },
                },
                t('relayReset'),
              ),
            ),
          );
        }
        if (drawerId === 'address') {
          const keys = dirtyKeysFor('address');
          return h(
            'div',
            null,
            h(
              Field,
              {
                label: t('fieldFullAddress'),
                hint: t('fieldFullAddressHint'),
                isOverridden: overridden(sources, 'fullAddress'),
                t,
              },
              h(Select, {
                value: settings.fullAddress ? 'full' : 'short',
                ariaLabel: t('fieldFullAddress'),
                options: [
                  ['short', t('formatShort')],
                  ['full', t('formatFull')],
                ],
                onChange: (value) => setSetting('fullAddress', value === 'full'),
              }),
            ),
            h(
              Field,
              {
                label: t('fieldRegionMode'),
                hint: t('fieldRegionModeHint'),
                isOverridden: overridden(sources, 'regionMode'),
                t,
              },
              h(Select, {
                value: settings.regionMode ?? 'auto',
                ariaLabel: t('fieldRegionMode'),
                options: [
                  ['auto', t('regionAuto')],
                  ['explicit', t('regionExplicit')],
                  ['hosts', t('regionHosts')],
                ],
                onChange: (value) => setSetting('regionMode', value),
              }),
            ),
            settings.regionMode === 'auto'
              ? null
              : h(
                  Field,
                  {
                    label: t('fieldRegionValue'),
                    isOverridden: overridden(sources, 'regionValue'),
                    t,
                  },
                  h(TextInput, {
                    value: settings.regionValue ?? '',
                    placeholder: settings.regionMode === 'hosts' ? t('regionHostsPlaceholder') : t('regionPlaceholder'),
                    ariaLabel: t('fieldRegionValue'),
                    onChange: (value) => setSetting('regionValue', value),
                  }),
                ),
            h(SaveBar, {
              dirty: keys.length > 0,
              busy: busy === 'settings',
              note: impactFor('address', keys.length > 0 ? keys : ['fullAddress']),
              onSave: () => void saveDrawer('address'),
              onReset: () => resetDrawer('address'),
              t,
            }),
            h(
              'div',
              { className: 'tcr-block' },
              h('span', { className: 'tcr-field-label' }, t('rotateTitle')),
              h('span', { className: 'tcr-field-hint' }, t('rotateHint')),
              h(
                'div',
                { className: 'tcr-actions' },
                h(
                  Button,
                  {
                    variant: rotateArmed ? 'danger' : 'secondary',
                    disabled: anyBusy || settings.addressMode === 'ephemeral',
                    onClick: () => (rotateArmed ? void rotate() : setRotateArmed(true)),
                  },
                  rotateArmed ? t('rotateArm') : t('rotate'),
                ),
                rotateArmed ? h(Button, { variant: 'ghost', onClick: () => setRotateArmed(false) }, t('cancel')) : null,
              ),
              settings.addressMode === 'ephemeral' ? h('p', { className: 'tcr-hint' }, t('rotateEphemeralHint')) : null,
              h('p', { className: 'tcr-hint' }, t('rotateCaveat')),
            ),
          );
        }
        if (drawerId === 'access') {
          const keys = dirtyKeysFor('access');
          return h(
            'div',
            null,
            h(
              'div',
              { className: 'tcr-block', style: { marginTop: 0, borderTop: 0, paddingTop: 8 } },
              h('span', { className: 'tcr-field-label' }, t('devicesTitle')),
              h('span', { className: 'tcr-field-hint' }, t('devicesHint')),
              h(Textarea, {
                value: devicesDraft,
                ariaLabel: t('devicesTitle'),
                onChange: (value) => {
                  setDevicesDraft(value);
                  setDevicesDirty(true);
                },
              }),
              h(
                'div',
                { className: 'tcr-actions' },
                h(
                  Button,
                  {
                    variant: 'primary',
                    disabled: !devicesDirty || busy === 'devices',
                    busy: busy === 'devices',
                    onClick: () => void saveDevices(),
                  },
                  busy === 'devices' ? t('busyDevices') : t('devicesSave'),
                ),
                h(
                  Button,
                  {
                    variant: 'ghost',
                    disabled: !devicesDirty || busy === 'devices',
                    onClick: () => {
                      setDevicesDraft((snapshot.devices?.allow ?? []).join('\n'));
                      setDevicesDirty(false);
                    },
                  },
                  t('devicesReset'),
                ),
                h(
                  'span',
                  { className: 'tcr-hint' },
                  snapshot.devices?.enforced ? t('devicesEnforced', { count: snapshot.devices.count }) : t('devicesOff'),
                ),
              ),
            ),
            h(
              'div',
              { className: 'tcr-block' },
              h('span', { className: 'tcr-field-label' }, t('credentialsTitle')),
              h(ToggleField, {
                label: t('fieldPsk'),
                hint: t('fieldPskHint'),
                checked: settings.psk,
                isOverridden: overridden(sources, 'psk'),
                onChange: (value) => setSetting('psk', value),
                t,
                innerRef: pskRef,
              }),
              h(ToggleField, {
                label: t('fieldHybrid'),
                hint: settings.psk ? t('fieldHybridHint') : t('hybridNeedsPsk'),
                checked: settings.hybrid,
                disabled: !settings.psk,
                isOverridden: overridden(sources, 'hybrid'),
                onChange: (value) => setSetting('hybrid', value),
                t,
                innerRef: hybridRef,
              }),
              settings.hybrid
                ? h('div', { className: 'tcr-inline-pq' }, h(LatticeIcon, { size: 15 }), t('pqOnInline'))
                : null,
              h(ToggleField, {
                label: t('fieldLogAccess'),
                hint: t('fieldLogAccessHint'),
                checked: settings.logAccess,
                isOverridden: overridden(sources, 'logAccess'),
                onChange: (value) => setSetting('logAccess', value),
                t,
              }),
              h(ToggleField, {
                label: t('fieldVerbose'),
                hint: t('fieldVerboseHint'),
                checked: settings.verbose,
                isOverridden: overridden(sources, 'verbose'),
                onChange: (value) => setSetting('verbose', value),
                t,
              }),
            ),
            h(SaveBar, {
              dirty: keys.length > 0,
              busy: busy === 'settings',
              note: impactFor('access', keys.length > 0 ? keys : ['psk', 'hybrid']),
              onSave: () => void saveDrawer('access'),
              onReset: () => resetDrawer('access'),
              t,
            }),
          );
        }
        const keys = dirtyKeysFor('automation');
        return h(
          'div',
          null,
          h(ToggleField, {
            label: t('fieldAutoStart'),
            hint: t('fieldAutoStartHint'),
            checked: settings.autoStart,
            isOverridden: overridden(sources, 'autoStart'),
            onChange: (value) => setSetting('autoStart', value),
            t,
          }),
          h(ToggleField, {
            label: t('fieldRestartEnabled'),
            hint: t('fieldRestartEnabledHint'),
            checked: settings.restartEnabled,
            isOverridden: overridden(sources, 'restartEnabled'),
            onChange: (value) => setSetting('restartEnabled', value),
            t,
          }),
          h(
            Field,
            {
              label: t('fieldMaxAttempts'),
              hint: t('fieldMaxAttemptsHint'),
              isOverridden: overridden(sources, 'maxRestartAttempts'),
              t,
            },
            h(TextInput, {
              type: 'number',
              min: 0,
              max: 100,
              value: settings.maxRestartAttempts ?? 0,
              ariaLabel: t('fieldMaxAttempts'),
              onChange: (value) => setSetting('maxRestartAttempts', value),
            }),
          ),
          h(
            Field,
            {
              label: t('fieldBaseDelay'),
              hint: t('fieldBaseDelayHint'),
              isOverridden: overridden(sources, 'restartBaseDelayMs'),
              t,
            },
            h(TextInput, {
              type: 'number',
              min: 100,
              max: 60000,
              step: 100,
              value: settings.restartBaseDelayMs ?? 500,
              ariaLabel: t('fieldBaseDelay'),
              onChange: (value) => setSetting('restartBaseDelayMs', value),
            }),
          ),
          h(
            Field,
            {
              label: t('fieldMaxDelay'),
              hint: t('fieldMaxDelayHint'),
              isOverridden: overridden(sources, 'restartMaxDelayMs'),
              t,
            },
            h(TextInput, {
              type: 'number',
              min: 1000,
              max: 600000,
              step: 1000,
              value: settings.restartMaxDelayMs ?? 30000,
              ariaLabel: t('fieldMaxDelay'),
              onChange: (value) => setSetting('restartMaxDelayMs', value),
            }),
          ),
          h('p', { className: 'tcr-hint' }, t('automationNote')),
          h(SaveBar, {
            dirty: keys.length > 0,
            busy: busy === 'settings',
            note: impactFor('automation', keys),
            onSave: () => void saveDrawer('automation'),
            onReset: () => resetDrawer('automation'),
            t,
          }),
          h(
            'div',
            { className: 'tcr-block' },
            h(ToggleField, {
              label: t('fieldSidebar'),
              hint: t('fieldSidebarHint'),
              checked: snapshot.preferences?.sidebarEntry !== false,
              disabled: Boolean(busy),
              onChange: (value) => void setSidebarEntry(value),
              t,
            }),
          ),
        );
      };

      const renderLoading = () => h('div', { className: 'tcr-skeleton', 'aria-hidden': 'true' }, [
        h('div', { key: 'a', className: 'tcr-skeleton-line', style: { width: '38%', height: 22 } }),
        h('div', { key: 'b', className: 'tcr-skeleton-line', style: { width: '92%' } }),
        h('div', { key: 'c', className: 'tcr-skeleton-line', style: { width: '64%' } }),
      ]);

      const header = h(
        'div',
        { className: 'tcr-head' },
        h(
          'div',
          { className: 'tcr-brand' },
          h('span', { className: 'tcr-mark', 'aria-hidden': 'true' }, h(BrandMark, { size: 34 })),
          h('h2', { className: 'tcr-title' }, t('title')),
          h(
            'div',
            { className: 'tcr-head-right' },
            h(
              'span',
              { className: 'tcr-head-ornament', 'aria-hidden': 'true' },
              h(NightStarIcon, { size: 12 }),
              h(DotMatrixIcon, { size: 15 }),
            ),
            desktop ? h('span', { className: 'tcr-surface' }, t('surfaceDesktop')) : null,
          ),
        ),
        h('p', { className: 'tcr-subtitle' }, t('subtitle')),
      );

      if (!snapshot) {
        return h(
          'section',
          { className: 'tcr-section' },
          h('style', null, STYLE),
          header,
          error
            ? h(
                Alert,
                { tone: 'danger', title: t('unavailableTitle') },
                h('p', null, t('unavailableBody')),
                h('p', { className: 'tcr-mono' }, error),
                h('div', { className: 'tcr-actions' }, h(Button, { onClick: () => void reload() }, t('retry'))),
              )
            : h(
                'div',
                null,
                h('p', { className: 'tcr-hint', role: 'status', 'aria-live': 'polite' }, t('loading')),
                renderLoading(),
              ),
        );
      }

      const overview = h(
        'div',
        {
          className: 'tcr-room',
          id: 'tcr-room-overview',
          role: 'tabpanel',
          'aria-labelledby': 'tcr-tab-overview',
          'data-testid': 'room-overview',
          hidden: room !== 'overview',
        },
        h(Hero, {
          snapshot,
          t,
          busy,
          act,
          rotateArmed,
          onArmRotate: () => setRotateArmed(true),
          onCancelRotate: () => setRotateArmed(false),
          onRotate: rotate,
        }),
        desktop ? h('p', { className: 'tcr-hint' }, t('surfaceHint')) : null,
        binaryMissing
          ? h(
              Alert,
              { tone: 'warn', title: t('installMissingTitle') },
              h('p', null, t('installMissingBody')),
              h('div', { className: 'tcr-actions' }, h(Button, { onClick: () => setRoom('diagnostics') }, t('installGo'))),
            )
          : null,
        snapshot.door?.phase === 'error'
          ? h(Alert, { tone: 'danger', title: t('doorErrorTitle') }, snapshot.door.lastError ?? t('unknown'))
          : null,
        tailcat.lastError && phase === 'error' && !binaryMissing
          ? h(Alert, { tone: 'danger', title: t('lastErrorTitle') }, h('span', { className: 'tcr-mono' }, tailcat.lastError))
          : null,
        h(Ticket, {
          snapshot,
          t,
          showAddress,
          setShowAddress,
          showQr,
          setShowQr,
          report,
        }),
        settings.hybrid === false ? h(PqCallout, { t, onEnable: openPqSettings }) : null,
        h(Steps, { enforced: snapshot.devices?.enforced === true, t }),
        h(Keeper, { t }),
      );

      const settingsRoom = h(
        'div',
        {
          className: 'tcr-room',
          id: 'tcr-room-settings',
          role: 'tabpanel',
          'aria-labelledby': 'tcr-tab-settings',
          'data-testid': 'room-settings',
          hidden: room !== 'settings',
        },
        h('p', { className: 'tcr-hint' }, t('settingsIntro')),
        h(
          'div',
          { className: 'tcr-drawers' },
          DRAWERS.map((drawer) =>
            h(
              Drawer,
              {
                key: drawer.id,
                id: drawer.id,
                title: t(drawer.title),
                summary: summary[drawer.id],
                isOverridden: isOverridden(drawer.id),
                open: Boolean(openDrawers[drawer.id]),
                onToggle: () => drawerToggle(drawer.id),
                t,
              },
              drawerBody(drawer.id),
            ),
          ),
        ),
      );

      const warnings = [
        ...(tailcat.warnings ?? []),
        ...(snapshot.warnings ?? []),
        ...(installerWarnings(snapshot) ?? []),
      ];
      const door = snapshot.door ?? {};
      const diagnosticsFacts = [
        { label: t('diagSurface'), value: desktop ? t('surfaceDesktop') : t('surfaceWeb') },
        { label: t('diagPhase'), value: t(PHASE_KEY[phase] ?? 'statusUnknown') },
        { label: t('diagAddressMode'), value: settings.addressMode === 'ephemeral' ? t('modeEphemeral') : t('modeStable') },
        { label: t('diagKeyName'), value: settings.keyName ?? t('unknown'), mono: true },
        { label: t('diagVersion'), value: tailcat.binary?.version ?? t('unknown') },
        { label: t('diagBinary'), value: tailcat.binary?.resolved ?? snapshot.config?.binaryPath ?? t('unknown'), mono: true },
        { label: t('diagBinarySource'), value: sourceLabel(tailcat.binary?.source, t) },
        { label: t('diagRegion'), value: tailcat.region ? `${tailcat.region.name} (${tailcat.region.id})` : t('unknown') },
        { label: t('diagDerpMap'), value: relay.custom ? relay.mapUrl : t('relayOfficial'), mono: relay.custom },
        { label: t('diagFormat'), value: settings.fullAddress ? t('formatFull') : t('formatShort') },
        { label: t('diagExtraTargets'), value: settings.extraTargets?.length ? settings.extraTargets.join(', ') : t('none'), mono: Boolean(settings.extraTargets?.length) },
        { label: t('diagRestarts'), value: String(tailcat.restarts ?? 0) },
        { label: t('diagDoor'), value: door.mode === 'socket' ? `${t('modeSocket')} ${door.socketPath ?? ''}` : `${t('modeTcp')} 127.0.0.1:${door.port ?? ''}`, mono: true },
        { label: t('diagTarget'), value: door.target ? `${door.target.host}:${door.target.port}` : t('unknown'), mono: true },
        { label: t('diagLastError'), value: tailcat.lastError ?? t('never') },
        { label: t('diagPreferences'), value: snapshot.preferences?.file ?? t('unknown'), mono: true },
        { label: t('diagDevicesFile'), value: snapshot.devices?.file ?? t('unknown'), mono: true },
      ];
      const diagnosticsRoom = h(
        'div',
        {
          className: 'tcr-room',
          id: 'tcr-room-diagnostics',
          role: 'tabpanel',
          'aria-labelledby': 'tcr-tab-diagnostics',
          'data-testid': 'room-diagnostics',
          hidden: room !== 'diagnostics',
        },
        h(
          'section',
          { className: 'tcr-panel' },
          h(
            'div',
            { className: 'tcr-panel-head' },
            h('span', { className: 'tcr-panel-icon', 'aria-hidden': 'true' }, h(DiagIcon, { id: 'facts' })),
            h('h3', { className: 'tcr-section-title' }, t('diagFacts')),
          ),
          h(Facts, { items: diagnosticsFacts }),
        ),
        h(InstallPanel, { snapshot, t, busy, act }),
        warnings.length > 0
          ? h(Alert, { tone: 'warn', title: t('diagWarnings') }, h('ul', { className: 'tcr-warning-list' }, warnings.map((warning, index) => h('li', { key: index }, warning))))
          : null,
        h(
          'section',
          { className: 'tcr-panel' },
          h(
            'div',
            { className: 'tcr-panel-head' },
            h('span', { className: 'tcr-panel-icon', 'aria-hidden': 'true' }, h(DiagIcon, { id: 'recent' })),
            h('h3', { className: 'tcr-section-title' }, t('diagRecent')),
          ),
          h(Connections, { tailcat, t }),
        ),
        h(
          'section',
          { className: 'tcr-panel tcr-log-card' },
          h(
            'details',
            { className: 'tcr-log' },
            h(
              'summary',
              null,
              h('span', { className: 'tcr-panel-icon', 'aria-hidden': 'true' }, h(DiagIcon, { id: 'log' })),
              h('span', null, t('diagLogs')),
              h('span', { className: 'tcr-log-chevron', 'aria-hidden': 'true' }, h(ChevronIcon, { size: 15 })),
            ),
            h('p', { className: 'tcr-hint tcr-log-hint' }, t('logsHint')),
            h(
              'div',
              { className: 'tcr-log-body' },
              tailcat.stderrTail?.length ? tailcat.stderrTail.join('\n') : t('logsEmpty'),
            ),
          ),
        ),
        h(
          'div',
          { className: 'tcr-footer' },
          h('span', null, `${snapshot.plugin?.name ?? '@ds-hu/dsh-tailcat-remote'} v${snapshot.plugin?.version ?? ''}`),
          h('span', null, t('footerNote')),
        ),
      );

      return h(
        'section',
        { className: 'tcr-section' },
        h('style', null, STYLE),
        header,
        h(RoomNav, { room, setRoom, t }),
        displayedNotice
          ? h(Notice, {
              notice: displayedNotice,
              t,
              onClose: () => {
                setLocalNotice(null);
                setNotice(null);
              },
            })
          : null,
        error
          ? h(
              Alert,
              { tone: 'danger', title: t('unavailableTitle') },
              h('p', null, t('unavailableBody')),
              h('p', { className: 'tcr-mono' }, error),
            )
          : null,
        overview,
        settingsRoom,
        diagnosticsRoom,
      );
    }

    /**
     * @param {string|null|undefined} source - binary source.
     * @param {Function} t - translator.
     * @returns {string} source label.
     */
    function sourceLabel(source, t) {
      if (source === 'managed') return t('sourceManaged');
      if (source === 'config') return t('sourceConfig');
      if (source === 'path') return t('sourcePath');
      return t('sourceUnavailable');
    }

    /**
     * @param {object} snapshot - read model.
     * @returns {string[]} installer and storage warnings worth surfacing.
     */
    function installerWarnings(snapshot) {
      const warnings = [];
      for (const warning of snapshot.devices?.warnings ?? []) warnings.push(warning);
      for (const warning of snapshot.preferences?.warnings ?? []) warnings.push(warning);
      return warnings;
    }

    /**
     * @param {string[]} targets - canonical mappings.
     * @returns {Array<{virtual: string, target: string}>} editable rows.
     */
    function splitExtraTargets(targets) {
      return targets.map((target) => {
        const split = target.indexOf(':');
        return { virtual: target.slice(0, split), target: target.slice(split + 1) };
      });
    }

    /**
     * The same page in a main-area slot: a sidebar row addresses a main panel,
     * so the row needs a page to select. This wrapper owns the page-level
     * scroll that the Settings dialog would otherwise own.
     */
    function RemotePage({ t }) {
      return h('div', { className: 'tcr-page' }, h('div', { className: 'tcr-page-inner' }, h(RemoteSection, { t })));
    }

    /**
     * Reads whether the panel preference still asks for a sidebar row. The
     * Settings section and the main-area page are registered unconditionally;
     * only the shortcut row is optional, so a failed read keeps the documented
     * default instead of hiding a feature over one request.
     * @returns {Promise<boolean>} whether to register the sidebar row.
     */
    async function readSidebarEntry() {
      if (typeof fetch !== 'function') return true;
      try {
        const response = await fetch(API, {
          method: 'GET',
          headers: { accept: 'application/json' },
          cache: 'no-store',
          credentials: 'same-origin',
        });
        if (!response.ok) return true;
        const data = await response.json();
        return data?.preferences?.sidebarEntry !== false;
      } catch {
        return true;
      }
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS);
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'tailcat-remote: dictionaries');
        ctx.effect(
          () =>
            ctx.slots.inject('settings.section', () =>
              ctx.slots.register(
                {
                  name: 'settings.section',
                  id: 'tailcat-remote',
                  order: 30,
                  label: () => translate(t, 'nav'),
                  locale: NS,
                },
                RemoteSection,
              ),
            ),
          'tailcat-remote: settings section',
        );
        ctx.effect(
          () =>
            ctx.slots.inject('settings.section.icon', () =>
              ctx.slots.register(
                {
                  name: 'settings.section.icon',
                  id: 'tailcat-remote',
                },
                PanelIcon,
              ),
            ),
          'tailcat-remote: settings section icon',
        );
        ctx.effect(
          () =>
            ctx.slots.inject('main', () =>
              ctx.slots.register(
                {
                  name: 'main',
                  key: 'tailcat-remote',
                  locale: NS,
                },
                RemotePage,
              ),
            ),
          'tailcat-remote: page',
        );
        ctx.effect(() => {
          let disposed = false;
          let row;
          void readSidebarEntry().then((enabled) => {
            if (disposed || !enabled) return;
            row = ctx.slots.inject('sidebar.panellist', () =>
              ctx.slots.register(
                {
                  name: 'sidebar.panellist',
                  id: 'tailcat-remote',
                  order: 30,
                  label: () => translate(t, 'nav'),
                },
                PanelIcon,
              ),
            );
          });
          return () => {
            disposed = true;
            row?.();
          };
        }, 'tailcat-remote: sidebar row');
      },
    };
  },
});
