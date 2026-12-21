import assert from 'node:assert/strict';
import test from 'node:test';
import { createCapabilitySession } from '../src/auth.js';
import { Door } from '../src/door.js';
import { makeHostContext } from './helpers/host-context.mjs';

const CONFIG = { listen: 'tcp', port: 13080, socketPath: '' };

function fakeSocket() {
  return {
    destroyed: false,
    writable: true,
    written: null,
    end(chunk) {
      this.written = String(chunk);
    },
    destroy() {
      this.destroyed = true;
    },
  };
}

/**
 * A Door whose raw splice is captured instead of opening a socket, plus the
 * request facts the door handed to admission and cookie derivation.
 */
function makeDoor({
  admission,
  cookiePair = 'dsh-tailcat-abc=secret',
  cookiePairFor = null,
} = {}) {
  const admitted = [];
  const cookieRequests = [];
  const splices = [];
  const warnings = [];
  const ctx = makeHostContext({
    connection: {
      admit(request) {
        admitted.push(request);
        return typeof admission === 'function' ? admission(request) : admission;
      },
    },
    webServer: { protocol: 'http:', port: 3080, host: '127.0.0.1' },
  });
  const session = {
    cookiePairFor(headers) {
      cookieRequests.push(headers);
      return cookiePairFor ? cookiePairFor(headers) : cookiePair;
    },
  };
  const door = new Door(
    ctx,
    CONFIG,
    { warn: (line) => warnings.push(line), info: () => {} },
    session,
  );
  door.splice = (socket, buffer) => {
    splices.push({ socket, buffer: Buffer.from(buffer) });
  };
  return { door, admitted, cookieRequests, splices, warnings };
}

function request(target = '/', headers = 'Host: 127.0.0.1:3080\r\n') {
  return `GET ${target} HTTP/1.1\r\n${headers}\r\n`;
}

function dispatch(door, raw) {
  const socket = fakeSocket();
  door.dispatch(socket, Buffer.from(raw));
  return socket;
}

function written(socket) {
  return socket.written ?? '';
}

test('a bootstrap 401 becomes a 303 with the per-Host capability cookie', () => {
  const { door, admitted, cookieRequests } = makeDoor({
    admission: { rejection: 401 },
    cookiePair: 'dsh-tailcat-abc=secret',
  });
  const socket = dispatch(door, request());

  assert.deepEqual(admitted, [
    { method: 'GET', url: '/', headers: { host: '127.0.0.1:3080' } },
  ]);
  assert.equal(cookieRequests.length, 1);
  assert.equal(cookieRequests[0].host, '127.0.0.1:3080');

  const response = written(socket);
  assert.ok(response.startsWith('HTTP/1.1 303 See Other\r\n'));
  assert.match(response, /^Set-Cookie: dsh-tailcat-abc=secret; HttpOnly; Path=\/; SameSite=Lax\r$/m);
  assert.match(response, /^cache-control: no-store\r$/m);
  assert.match(response, /^location: \.\/\r$/m);
  assert.match(response, /^content-length: 0\r$/m);
  assert.equal(response.endsWith('\r\n\r\n'), true, 'the 303 carries an empty body');
  assert.equal(response.includes('Secure'), false, 'the door is a plain-HTTP endpoint');
  assert.equal(response.includes('token='), false, 'a token never enters the redirect URL');
});

test('a 403 admission is returned unchanged as 403', () => {
  const { door } = makeDoor({ admission: { rejection: 403 } });
  const socket = dispatch(door, request());
  const response = written(socket);

  assert.ok(response.startsWith('HTTP/1.1 403 Forbidden\r\n'));
  assert.ok(response.endsWith('Forbidden\n'));
  assert.equal(response.includes('Set-Cookie'), false);
});

test('a 503 admission is returned as 503, not folded into 400', () => {
  const { door } = makeDoor({ admission: { rejection: 503 } });
  const socket = dispatch(door, request());
  const response = written(socket);

  assert.ok(response.startsWith('HTTP/1.1 503 Service Unavailable\r\n'));
  assert.ok(response.endsWith('Service unavailable\n'));
  assert.equal(response.startsWith('HTTP/1.1 400'), false);
});

test('an admitted bootstrap request is spliced byte-for-byte', () => {
  const { door, splices } = makeDoor({ admission: { peer: { id: 'owner' } } });
  const raw = request();
  const socket = dispatch(door, raw);

  assert.equal(splices.length, 1);
  assert.equal(splices[0].socket, socket);
  assert.equal(splices[0].buffer.toString('utf8'), raw);
  assert.equal(socket.written, null);
});

test('a request admitted by a DSH credential is forwarded untouched', () => {
  const { door, admitted, splices } = makeDoor({
    admission: { peer: { id: 'dsh-owner' } },
  });
  const raw = request('/', 'Host: 127.0.0.1:3080\r\nCookie: dsh-auth-abc=signed\r\n');
  const socket = dispatch(door, raw);

  assert.equal(admitted.length, 1);
  assert.equal(admitted[0].headers.cookie, 'dsh-auth-abc=signed');
  assert.equal(splices.length, 1);
  assert.equal(splices[0].buffer.toString('utf8'), raw);
  assert.equal(socket.written, null);
});

test('the cookie the door issues is accepted by its provider for the same Host', async () => {
  const providers = [];
  const peer = { signal: { aborted: false }, dispose: async () => {} };
  const connection = {
    authentication: {
      register(provider) {
        providers.push(provider);
        return async () => {
          const index = providers.indexOf(provider);
          if (index !== -1) providers.splice(index, 1);
        };
      },
    },
    createPeer() {
      return peer;
    },
    admit(request) {
      for (const provider of [...providers]) {
        const found = provider.authenticate(request);
        if (found !== undefined) return { peer: found };
      }
      return { rejection: 401 };
    },
  };
  const ctx = makeHostContext(
    { connection, webServer: { protocol: 'http:', port: 3080, host: '127.0.0.1' } },
    ['connection', 'connection.authentication', 'webServer'],
  );
  const session = createCapabilitySession(ctx);
  const splices = [];
  const door = new Door(ctx, CONFIG, { warn: () => {}, info: () => {} }, session);
  door.splice = (socket, buffer) => splices.push(buffer);

  try {
    const first = fakeSocket();
    door.dispatch(first, Buffer.from(request()));
    const response = written(first);
    assert.ok(response.startsWith('HTTP/1.1 303 See Other\r\n'));
    const setCookie = /^Set-Cookie: ([^;]+)/m.exec(response);
    assert.ok(setCookie, 'the door issued a capability cookie');
    assert.equal(
      session.authenticate({ headers: { host: '127.0.0.1:3080', cookie: setCookie[1] } }),
      peer,
    );

    const raw = request('/', `Host: 127.0.0.1:3080\r\nCookie: ${setCookie[1]}\r\n`);
    const second = fakeSocket();
    door.dispatch(second, Buffer.from(raw));

    assert.equal(splices.length, 1);
    assert.equal(splices[0].toString('utf8'), raw);
    assert.equal(second.written, null);
  } finally {
    await session.dispose();
  }
});

test('a request that is not a bootstrap bypasses admission and splices directly', () => {
  const { door, admitted, splices } = makeDoor({ admission: { rejection: 403 } });
  const raw = request('/?token=launch');
  const socket = dispatch(door, raw);

  assert.equal(admitted.length, 0);
  assert.equal(splices.length, 1);
  assert.equal(splices[0].buffer.toString('utf8'), raw);
  assert.equal(socket.written, null);
});

test('a 401 bootstrap without a Host is refused instead of issued a cookie', () => {
  const { door, cookieRequests } = makeDoor({ admission: { rejection: 401 } });
  const socket = dispatch(door, request('/', ''));

  assert.equal(cookieRequests.length, 0);
  assert.ok(written(socket).startsWith('HTTP/1.1 400 Bad Request\r\n'));
});

test('a 401 bootstrap whose Host cannot scope a cookie is refused', () => {
  const { door } = makeDoor({
    admission: { rejection: 401 },
    cookiePairFor: () => undefined,
  });
  const socket = dispatch(door, request());

  assert.ok(written(socket).startsWith('HTTP/1.1 400 Bad Request\r\n'));
});
