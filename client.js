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
  var REVISION = 2;
  var previous = scope.__cuplivoHarnessCompat;
  if (previous && previous.revision >= REVISION) return;

  var REQUIRED = [
    'AbortSignal.any',
    'Promise.withResolvers',
    'Promise.try',
    'Array.prototype.toSorted',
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
      rotateCaveat: '更换地址不会让已经打开 Harness 的浏览器退出登录；这些会话到期后才失效。',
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
      rotateCaveat: 'Changing the address does not sign out browsers that already opened the Harness; those sessions end when they expire.',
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
        --tcr-line: var(--dsw-alias-border-l3, rgba(21, 24, 31, 0.12));
        --tcr-line-soft: var(--dsw-alias-border-l2, rgba(21, 24, 31, 0.07));
        --tcr-hover: var(--dsw-alias-interactive-bg-hover, rgba(21, 24, 31, 0.05));
        --tcr-accent: #a9641a;
        --tcr-accent-fill: #e8a23d;
        --tcr-accent-wash: color-mix(in srgb, #e8a23d 13%, transparent);
        --tcr-pq: #5b3fa8;
        --tcr-pq-wash: color-mix(in srgb, #6a4bc4 9%, transparent);
        --tcr-ok: var(--dsw-alias-state-success-primary, #17864a);
        --tcr-warn: var(--dsw-alias-state-warn-primary, #a96f14);
        --tcr-err: var(--dsw-alias-state-error-primary, #b3362a);
        --tcr-ticket-bg: #14171e;
        --tcr-ticket-ink: #f4efe6;
        --tcr-ticket-muted: rgba(244, 239, 230, 0.62);
        --tcr-ticket-line: rgba(244, 239, 230, 0.3);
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
        --tcr-accent: #f0b45c;
        --tcr-accent-fill: #f2b45c;
        --tcr-accent-wash: color-mix(in srgb, #f2b45c 16%, transparent);
        --tcr-pq: #b7a0ff;
        --tcr-pq-wash: color-mix(in srgb, #b7a0ff 13%, transparent);
        --tcr-ticket-bg: #1b1f27;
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
        background: var(--dsw-alias-bg-base, #fff);
      }
      .tcr-page-inner { max-width: 960px; margin: 0 auto; }

      .tcr-head { display: flex; flex-direction: column; gap: 7px; min-width: 0; }
      .tcr-brand { display: flex; align-items: center; gap: 11px; min-width: 0; }
      .tcr-mark { display: inline-flex; width: 34px; height: 34px; flex: 0 0 auto; }
      .tcr-mark svg { display: block; width: 100%; height: 100%; }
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
      .tcr-surface {
        margin-left: auto;
        flex: 0 0 auto;
        padding: 2px 8px;
        border: 1px solid var(--tcr-line);
        border-radius: 999px;
        font-size: 11px;
        line-height: 1.6;
        color: var(--tcr-muted);
        white-space: nowrap;
      }
      .tcr-subtitle { max-width: 64ch; font-size: 13px; line-height: 1.65; color: var(--tcr-muted); }

      .tcr-nav { display: flex; gap: 30px; border-bottom: 1px solid var(--tcr-line); margin-top: 2px; }
      .tcr-tab {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        margin-bottom: -1px;
        padding: 10px 0 9px;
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
      .tcr-tab[aria-selected='true'] { color: var(--tcr-ink); border-bottom-color: var(--tcr-accent-fill); }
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
      .tcr-tab:focus-visible, .tcr-drawer-head:focus-visible { outline: 2px solid var(--tcr-accent); outline-offset: 2px; }

      .tcr-room { display: flex; flex-direction: column; gap: 20px; min-width: 0; }
      .tcr-room[hidden] { display: none; }

      .tcr-notice {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        padding: 10px 12px;
        border: 1px solid var(--tcr-line);
        border-radius: 10px;
        background: var(--tcr-card);
        font-size: 12.5px;
        line-height: 1.55;
      }
      .tcr-notice[data-kind='ok'] {
        border-color: color-mix(in srgb, var(--tcr-ok) 32%, var(--tcr-line));
        background: color-mix(in srgb, var(--tcr-ok) 8%, var(--tcr-card));
      }
      .tcr-notice[data-kind='error'] {
        border-color: color-mix(in srgb, var(--tcr-err) 34%, var(--tcr-line));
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

      .tcr-hero { display: flex; flex-direction: column; min-width: 0; }
      .tcr-phaserow { display: flex; align-items: baseline; gap: 10px 16px; flex-wrap: wrap; min-width: 0; }
      .tcr-phase {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        font-family: var(--tcr-display);
        font-size: 28px;
        line-height: 1.15;
        font-weight: 600;
        letter-spacing: -0.01em;
        color: var(--tcr-ink);
      }
      .tcr-phase-dot {
        width: 8px;
        height: 8px;
        flex: 0 0 auto;
        border-radius: 50%;
        background: var(--tcr-muted);
        box-shadow: 0 0 0 4px color-mix(in srgb, var(--tcr-muted) 12%, transparent);
      }
      .tcr-hero[data-state='online'] .tcr-phase { color: var(--tcr-ok); }
      .tcr-hero[data-state='online'] .tcr-phase-dot {
        background: var(--tcr-ok);
        box-shadow: 0 0 0 4px color-mix(in srgb, var(--tcr-ok) 16%, transparent);
      }
      .tcr-hero[data-state='pending'] .tcr-phase { color: var(--tcr-warn); }
      .tcr-hero[data-state='pending'] .tcr-phase-dot { background: var(--tcr-warn); }
      .tcr-hero[data-state='error'] .tcr-phase { color: var(--tcr-err); }
      .tcr-hero[data-state='error'] .tcr-phase-dot { background: var(--tcr-err); }
      .tcr-fact { min-width: 0; font-size: 12.5px; line-height: 1.55; color: var(--tcr-muted); }
      .tcr-pqchip {
        display: inline-flex;
        align-items: center;
        height: 20px;
        padding: 0 8px;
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

      .tcr-wire { display: flex; align-items: center; min-width: 0; height: 64px; margin-top: 6px; --tcr-wire-color: var(--tcr-line); }
      .tcr-wire[data-state='online'] { --tcr-wire-color: var(--tcr-ok); }
      .tcr-wire[data-state='pending'] { --tcr-wire-color: var(--tcr-warn); }
      .tcr-wire[data-state='error'] { --tcr-wire-color: var(--tcr-err); }
      .tcr-wire-cat { display: block; width: 44px; height: 64px; flex: 0 0 auto; color: var(--tcr-ink); opacity: 0.62; }
      .tcr-wire[data-state='online'] .tcr-wire-cat { opacity: 0.82; }
      .tcr-wire-device { display: block; width: 34px; height: 64px; flex: 0 0 auto; color: var(--tcr-ink); opacity: 0.62; }
      .tcr-wire-seg { flex: 1 1 auto; min-width: 24px; height: 24px; overflow: hidden; animation: tcr-reveal 0.7s ease-out both; }
      .tcr-wire-seg svg { display: block; width: 100%; height: 24px; }
      .tcr-wire-path {
        fill: none;
        stroke: var(--tcr-wire-color);
        stroke-width: 2;
        stroke-linecap: round;
        vector-effect: non-scaling-stroke;
        transition: stroke 0.2s ease;
      }
      .tcr-wire[data-state='idle'] .tcr-wire-path { stroke-dasharray: 2 7; }
      .tcr-wire[data-state='error'] .tcr-wire-path { stroke-dasharray: 2 7; }
      .tcr-wire[data-state='pending'] .tcr-wire-path { stroke-dasharray: 6 6; animation: tcr-march 0.9s linear infinite; }
      .tcr-wire-labels { display: flex; justify-content: space-between; gap: 12px; margin-top: 2px; font-size: 11px; line-height: 1.4; color: var(--tcr-muted); }

      .tcr-ticket {
        position: relative;
        display: grid;
        grid-template-columns: minmax(0, 1fr) 152px;
        min-width: 0;
        border: 1px solid transparent;
        border-radius: var(--tcr-r);
        background: var(--tcr-ticket-bg);
        color: var(--tcr-ticket-ink);
        box-shadow: 0 18px 40px -32px rgba(0, 0, 0, 0.55);
      }
      body[data-ds-dark-theme] .tcr-ticket { border-color: rgba(242, 180, 92, 0.26); box-shadow: none; }
      .tcr-ticket-main { display: flex; flex-direction: column; gap: 9px; min-width: 0; padding: 18px 20px 16px; }
      .tcr-ticket-side {
        position: relative;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: flex-start;
        gap: 9px;
        padding: 16px 12px;
        border-left: 1.5px dashed var(--tcr-ticket-line);
      }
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
      .tcr-ticket-kicker { font-family: var(--tcr-display); font-size: 17px; line-height: 1.2; font-weight: 600; color: var(--tcr-ticket-ink); }
      .tcr-ticket-row { display: flex; align-items: flex-start; gap: 8px 10px; flex-wrap: wrap; min-width: 0; }
      .tcr-ticket-address {
        flex: 1 1 200px;
        min-width: 0;
        font-family: var(--tcr-mono);
        font-size: 12.5px;
        line-height: 1.6;
        letter-spacing: 0.01em;
        word-break: break-all;
        user-select: all;
      }
      .tcr-ticket-tools { display: flex; align-items: center; gap: 2px; flex-wrap: wrap; }
      .tcr-ticket-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        height: 26px;
        padding: 0 7px;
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
      .tcr-ticket-btn:hover { color: var(--tcr-ticket-ink); background: rgba(244, 239, 230, 0.08); }
      .tcr-ticket-btn:focus-visible { outline: 2px solid var(--tcr-accent-fill); outline-offset: 1px; }
      .tcr-ticket-rule { height: 1px; background: repeating-linear-gradient(90deg, var(--tcr-ticket-line) 0 4px, transparent 4px 9px); }
      .tcr-ticket-label { font-size: 11px; line-height: 1.3; color: var(--tcr-ticket-muted); }
      .tcr-ticket-code {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        padding: 6px 7px 6px 10px;
        border-radius: 9px;
        background: rgba(244, 239, 230, 0.07);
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
        min-height: 34px;
        padding: 8px 10px;
        border: 1px solid color-mix(in srgb, var(--tcr-accent-fill) 42%, transparent);
        border-radius: 8px;
        background: color-mix(in srgb, var(--tcr-accent-fill) 11%, transparent);
        color: var(--tcr-accent-fill);
        font: inherit;
        font-size: 12px;
        font-weight: 600;
        line-height: 1;
        text-align: left;
        cursor: pointer;
        transition: background 0.12s ease, border-color 0.12s ease;
      }
      .tcr-qr-toggle:hover { background: color-mix(in srgb, var(--tcr-accent-fill) 17%, transparent); border-color: color-mix(in srgb, var(--tcr-accent-fill) 60%, transparent); }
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
        border: 1px dashed var(--tcr-ticket-line);
        border-radius: 10px;
        background: rgba(244, 239, 230, 0.05);
      }
      .tcr-qr-plate { width: 156px; height: 156px; flex: 0 0 auto; padding: 10px; border-radius: 10px; background: #ffffff; }
      .tcr-qr-plate svg { display: block; width: 100%; height: 100%; }
      .tcr-qr-copy { display: flex; flex-direction: column; gap: 6px; min-width: 0; max-width: 30ch; padding-top: 2px; }
      .tcr-qr-note { font-size: 11px; line-height: 1.55; color: var(--tcr-ticket-muted); overflow-wrap: anywhere; }
      .tcr-qr-note code { font-family: var(--tcr-mono); color: var(--tcr-ticket-ink); }
      .tcr-qr-caption { margin: 0; font-size: 12px; font-weight: 600; line-height: 1.4; color: var(--tcr-ticket-ink); }
      .tcr-ticket-empty { display: flex; flex-direction: column; gap: 5px; padding: 26px 20px; }
      .tcr-ticket-empty-title { font-family: var(--tcr-display); font-size: 17px; line-height: 1.3; color: var(--tcr-ticket-ink); }
      .tcr-ticket-empty-body { font-size: 12px; line-height: 1.6; color: var(--tcr-ticket-muted); }
      .tcr-seal {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 56px;
        height: 56px;
        flex: 0 0 auto;
        border: 1.5px solid var(--tcr-accent-fill);
        border-radius: 50%;
        color: var(--tcr-accent-fill);
        transform: rotate(-6deg);
      }
      .tcr-seal svg { display: block; width: 30px; height: 30px; }
      .tcr-ticket-word {
        font-family: var(--tcr-display);
        font-size: 10px;
        line-height: 1;
        letter-spacing: 0.2em;
        color: var(--tcr-ticket-muted);
      }
      .tcr-barcode {
        width: 96px;
        height: 30px;
        margin-top: auto;
        flex: 0 0 auto;
        border-radius: 2px;
        opacity: 0.55;
        background: repeating-linear-gradient(
          90deg,
          var(--tcr-ticket-ink) 0 1.5px,
          transparent 1.5px 4px,
          var(--tcr-ticket-ink) 4px 6px,
          transparent 6px 8px,
          var(--tcr-ticket-ink) 8px 9px,
          transparent 9px 13px
        );
      }
      .tcr-ticket-number { font-family: var(--tcr-mono); font-size: 11px; line-height: 1; color: var(--tcr-ticket-muted); }
      .tcr-ticket-side .tcr-ticket-btn { width: 100%; border-color: rgba(244, 239, 230, 0.18); }
      .tcr-ticket-side .tcr-ticket-btn:hover { border-color: rgba(244, 239, 230, 0.3); }

      .tcr-pq {
        display: flex;
        align-items: flex-start;
        gap: 12px;
        padding: 14px 16px;
        border: 1px solid color-mix(in srgb, var(--tcr-pq) 26%, var(--tcr-line));
        border-radius: 14px;
        background: var(--tcr-pq-wash);
      }
      .tcr-pq-icon { display: flex; flex: 0 0 auto; padding-top: 1px; color: var(--tcr-pq); }
      .tcr-pq-main { display: flex; flex: 1 1 auto; flex-direction: column; gap: 3px; min-width: 0; }
      .tcr-pq-title { font-size: 14px; font-weight: 600; line-height: 1.45; color: var(--tcr-ink); }
      .tcr-pq-body { font-size: 12.5px; line-height: 1.62; color: var(--tcr-faint); }
      .tcr-pq-actions { display: flex; justify-content: flex-start; margin-top: 3px; }
      .tcr-btn.tcr-btn-pq {
        height: 28px;
        padding: 0 9px;
        border: 1px solid color-mix(in srgb, var(--tcr-pq) 35%, transparent);
        border-radius: 8px;
        background: transparent;
        color: var(--tcr-pq);
        font-size: 12px;
      }
      .tcr-btn-pq:hover:not(:disabled) { background: color-mix(in srgb, var(--tcr-pq) 10%, transparent); }

      .tcr-steps { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 18px; }
      .tcr-step { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
      .tcr-step-num {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 22px;
        height: 22px;
        margin-bottom: 3px;
        border: 1px solid color-mix(in srgb, var(--tcr-accent-fill) 55%, var(--tcr-line));
        border-radius: 50%;
        color: var(--tcr-accent);
        font-size: 11.5px;
        font-weight: 600;
        line-height: 1;
      }
      .tcr-section-title { margin: 0; font-family: var(--tcr-display); font-size: 19px; line-height: 1.3; font-weight: 600; letter-spacing: -0.01em; color: var(--tcr-ink); }
      .tcr-step-title { font-size: 13px; font-weight: 600; line-height: 1.45; color: var(--tcr-ink); }
      .tcr-step-body { font-size: 12px; line-height: 1.6; color: var(--tcr-muted); }
      .tcr-step-warn { margin-top: 7px; font-size: 11.5px; line-height: 1.55; color: var(--dsw-alias-state-warn-primary, #b45309); }
      .tcr-step-link {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        align-self: flex-start;
        color: var(--tcr-accent);
        font-size: 12px;
        text-decoration: none;
        border-bottom: 1px solid color-mix(in srgb, var(--tcr-accent) 40%, transparent);
      }
      .tcr-step-link:hover { border-bottom-color: var(--tcr-accent); }
      .tcr-step-code {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        margin-top: 2px;
        padding: 6px 6px 6px 9px;
        border: 1px solid var(--tcr-line);
        border-radius: 9px;
        background: var(--tcr-card);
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

      .tcr-drawers { display: flex; flex-direction: column; gap: 10px; }
      .tcr-drawer { border: 1px solid var(--tcr-line); border-radius: 14px; background: var(--tcr-card); overflow: hidden; }
      .tcr-drawer-head {
        appearance: none;
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto 18px;
        grid-template-areas: 'title summary chevron';
        align-items: center;
        gap: 4px 12px;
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
      .tcr-drawer-title { grid-area: title; display: inline-flex; align-items: center; gap: 7px; font-size: 14px; font-weight: 600; line-height: 1.4; }
      .tcr-drawer-summary {
        grid-area: summary;
        min-width: 0;
        overflow: hidden;
        font-size: 11.5px;
        line-height: 1.4;
        color: var(--tcr-muted);
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .tcr-drawer-chevron { grid-area: chevron; display: flex; color: var(--tcr-muted); transition: transform 0.15s ease; }
      .tcr-drawer[data-open='true'] .tcr-drawer-chevron { transform: rotate(180deg); }
      .tcr-drawer[data-open='true'] .tcr-drawer-head { border-bottom: 1px solid var(--tcr-line-soft); }
      .tcr-drawer-body { padding: 2px 16px 15px; }
      .tcr-override-dot {
        width: 6px;
        height: 6px;
        flex: 0 0 auto;
        border: 1.5px solid var(--tcr-accent);
        border-radius: 50%;
        background: transparent;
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
      .tcr-field-label { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 500; line-height: 1.45; color: var(--tcr-ink); }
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
      .tcr-switch[aria-checked='true'] { border-color: transparent; background: var(--dsw-alias-brand-primary, #15181f); }
      .tcr-switch[aria-checked='true']::after {
        transform: translateX(16px);
        background: var(--dsw-alias-label-primary-foreground, #ffffff);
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
        background: transparent;
        color: var(--tcr-ink);
        font-family: var(--tcr-body);
        font-size: 12.5px;
        line-height: 1;
        white-space: nowrap;
        cursor: pointer;
        transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease, opacity 0.12s ease;
      }
      .tcr-btn:hover:not(:disabled) { background: var(--tcr-hover); }
      .tcr-btn:focus-visible { outline: 2px solid var(--tcr-accent); outline-offset: 2px; }
      .tcr-btn:disabled { opacity: 0.42; cursor: not-allowed; }
      .tcr-btn-primary:disabled { background: transparent; color: var(--tcr-muted); border-color: var(--tcr-line); }
      .tcr-btn-primary {
        border-color: transparent;
        background: var(--dsw-alias-button-primary-fill, #15181f);
        color: var(--dsw-alias-label-primary-foreground, #ffffff);
      }
      .tcr-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, #2b2f36); }
      .tcr-btn-ghost { border-color: transparent; color: var(--tcr-muted); }
      .tcr-btn-ghost:hover:not(:disabled) { background: var(--tcr-hover); color: var(--tcr-ink); }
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
        margin-top: 4px;
        padding-top: 12px;
        border-top: 1px solid var(--tcr-line-soft);
      }
      .tcr-savebar-note { min-width: 0; font-size: 11.5px; line-height: 1.5; color: var(--tcr-muted); }
      .tcr-savebar-note[data-dirty='true'] { color: var(--tcr-warn); }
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
        background: color-mix(in srgb, var(--tcr-warn) 8%, var(--tcr-card));
      }
      .tcr-alert[data-tone='danger'] {
        border-color: color-mix(in srgb, var(--tcr-err) 34%, var(--tcr-line));
        background: color-mix(in srgb, var(--tcr-err) 8%, var(--tcr-card));
      }
      .tcr-alert-title { font-size: 12.5px; font-weight: 600; }
      .tcr-alert-body { color: var(--tcr-faint); overflow-wrap: anywhere; }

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
      .tcr-recent-empty { padding: 8px 0; font-size: 12px; color: var(--tcr-muted); }

      .tcr-log { margin-top: 2px; }
      .tcr-log summary {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 12px;
        border: 1px solid var(--tcr-line);
        border-radius: var(--tcr-r-ctl);
        background: var(--tcr-card);
        font-size: 12.5px;
        cursor: pointer;
        list-style: none;
      }
      .tcr-log summary::-webkit-details-marker { display: none; }
      .tcr-log summary::after { content: ''; width: 7px; height: 7px; margin-left: auto; border-right: 1.5px solid var(--tcr-muted); border-bottom: 1.5px solid var(--tcr-muted); transform: rotate(45deg); transition: transform 0.15s ease; }
      .tcr-log[open] summary::after { transform: rotate(-135deg); }
      .tcr-log-body {
        max-height: 220px;
        margin-top: 8px;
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
        gap: 7px;
        padding: 14px 16px;
        border: 1px solid var(--tcr-line);
        border-radius: 14px;
        background: var(--tcr-card);
      }
      .tcr-install-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
      .tcr-install-title { font-size: 13.5px; font-weight: 600; line-height: 1.45; }
      .tcr-install-body { font-size: 12px; line-height: 1.6; color: var(--tcr-muted); overflow-wrap: anywhere; }
      .tcr-progress { height: 4px; overflow: hidden; border-radius: 999px; background: var(--tcr-line-soft); }
      .tcr-progress-bar { height: 100%; border-radius: inherit; background: var(--tcr-accent-fill); transition: width 0.25s ease; }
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
      @keyframes tcr-march { to { stroke-dashoffset: -12; } }
      @keyframes tcr-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }

      @container (max-width: 620px) {
        .tcr-title { font-size: 21px; }
        .tcr-nav { justify-content: space-between; gap: 0; }
        .tcr-tab { flex: 1 1 0; justify-content: center; gap: 6px; padding: 10px 2px 9px; font-size: 12.5px; }
        .tcr-phase { font-size: 24px; }
        .tcr-hero-actions { width: 100%; margin-top: 8px; margin-left: 0; }
        .tcr-hero-actions .tcr-btn { flex: 0 0 auto; }
        .tcr-wire { height: 50px; }
        .tcr-wire-cat { width: 34px; height: 50px; }
        .tcr-wire-device { width: 28px; height: 50px; }
        .tcr-ticket { grid-template-columns: minmax(0, 1fr); }
        .tcr-ticket-main { padding: 16px 16px 14px; }
        .tcr-ticket-side {
          flex-direction: row;
          align-items: center;
          justify-content: flex-start;
          gap: 10px;
          padding: 12px 16px;
          border-top: 1.5px dashed var(--tcr-ticket-line);
          border-left: 0;
        }
        .tcr-ticket-side::before { top: -7.5px; left: -7.5px; bottom: auto; }
        .tcr-ticket-side::after { top: -7.5px; right: -7.5px; left: auto; bottom: auto; }
        .tcr-ticket-side .tcr-seal { width: 44px; height: 44px; }
        .tcr-ticket-side .tcr-barcode { width: 64px; height: 20px; margin: 0 0 0 auto; }
        .tcr-ticket-side .tcr-seal svg { width: 24px; height: 24px; }
        .tcr-ticket-address { flex-basis: 160px; font-size: 12px; }
        .tcr-ticket-qr { padding: 10px; }
        .tcr-ticket-qr { align-self: stretch; width: auto; }
        .tcr-qr-plate { width: 132px; height: 132px; padding: 8px; }
        .tcr-steps { gap: 12px; }
        .tcr-drawer-head {
          grid-template-columns: minmax(0, 1fr) 18px;
          grid-template-areas: 'title chevron' 'summary summary';
          row-gap: 2px;
          padding: 12px 14px;
        }
        .tcr-drawer-summary { white-space: normal; overflow: visible; text-overflow: clip; }
        .tcr-drawer-body { padding: 2px 14px 14px; }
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
        .tcr-facts { grid-template-columns: minmax(0, 1fr); }
        .tcr-recent-row { grid-template-columns: 1.5fr 0.7fr 0.8fr; }
        .tcr-recent-row > :nth-child(4), .tcr-recent-row > :nth-child(5) { display: none; }
        .tcr-footer { flex-direction: column; gap: 4px; }
      }
      @container (max-width: 480px) {
        .tcr-steps { grid-template-columns: minmax(0, 1fr); gap: 14px; }
      }
      @container (max-width: 380px) {
        .tcr-ticket-word { display: none; }
        .tcr-ticket-number { font-size: 10px; }
        .tcr-tab { font-size: 12px; gap: 5px; }
      }
      @media (max-width: 767px) {
        .tcr-page { padding: 20px 14px 32px; }
      }
      @media (prefers-reduced-motion: reduce) {
        .tcr-wire-seg, .tcr-wire-path, .tcr-skeleton-line { animation: none !important; }
        .tcr-btn, .tcr-switch, .tcr-tab, .tcr-drawer-chevron, .tcr-ticket-btn, .tcr-drawer-head { transition: none !important; }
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

    /**
     * The color mark used in the page header. Adapted from Twemoji U+1F431,
     * CC-BY 4.0, recolored to the project palette (attribution in NOTICE).
     * @param {{ size?: number }} props - mark size.
     */
    function CatMark({ size = 34 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 48 48', 'aria-hidden': 'true', focusable: 'false' },
        h('rect', { width: 48, height: 48, rx: 12, fill: '#14171e' }),
        h('rect', {
          x: 0.75,
          y: 0.75,
          width: 46.5,
          height: 46.5,
          rx: 11.25,
          fill: 'none',
          stroke: '#f2b45c',
          strokeOpacity: 0.26,
        }),
        h(
          'g',
          { transform: 'translate(7.14 7.62) scale(0.938)' },
          h('path', {
            fill: '#f2b45c',
            d: 'M32.348 13.999s3.445-8.812 1.651-11.998c-.604-1.073-8 1.998-10.723 5.442 0 0-2.586-.86-5.276-.86s-5.276.86-5.276.86C10.001 3.999 2.605.928 2.001 2.001.207 5.187 3.652 13.999 3.652 13.999c-.897 1.722-1.233 4.345-1.555 7.16-.354 3.086.35 5.546.658 6.089.35.617 2.123 2.605 4.484 4.306 3.587 2.583 8.967 3.445 10.761 3.445s7.174-.861 10.761-3.445c2.361-1.701 4.134-3.689 4.484-4.306.308-.543 1.012-3.003.659-6.089-.324-2.814-.659-5.438-1.556-7.16z',
          }),
          h('path', {
            fill: '#d98a2b',
            d: 'M2.359 2.971c.2-.599 5.348 2.173 6.518 5.404 0 0-3.808 2.624-4.528 4.624 0 0-2.99-7.028-1.99-10.028z',
          }),
          h('path', {
            fill: '#f2b45c',
            d: 'M5.98 7.261c0-1.414 5.457 2.733 4.457 3.733s-1.255.72-2.255 1.72S5.98 8.261 5.98 7.261z',
          }),
          h('path', {
            fill: '#d98a2b',
            d: 'M33.641 2.971c-.2-.599-5.348 2.173-6.518 5.404 0 0 3.808 2.624 4.528 4.624 0 0 2.99-7.028 1.99-10.028z',
          }),
          h('path', {
            fill: '#f2b45c',
            d: 'M30.02 7.261c0-1.414-5.457 2.733-4.457 3.733s1.255.72 2.255 1.72 2.202-4.453 2.202-5.453z',
          }),
          h('path', {
            fill: '#1a1d24',
            d: 'M14.001 20.001c0 1.105-.896 1.999-2 1.999s-2-.894-2-1.999c0-1.104.896-1.999 2-1.999s2 .896 2 1.999zm11.998 0c0 1.105-.896 1.999-2 1.999-1.105 0-2-.894-2-1.999 0-1.104.895-1.999 2-1.999s2 .896 2 1.999z',
          }),
          h('path', {
            fill: '#fbe7c6',
            d: 'M2.201 30.458c-.148 0-.294-.065-.393-.19-.171-.217-.134-.531.083-.702.162-.127 4.02-3.12 10.648-2.605.275.021.481.261.46.536-.021.275-.257.501-.537.46-6.233-.474-9.915 2.366-9.951 2.395-.093.07-.202.106-.31.106zm8.868-4.663c-.049 0-.1-.007-.149-.022-4.79-1.497-8.737-.347-8.777-.336-.265.081-.543-.07-.623-.335-.079-.265.071-.543.335-.622.173-.052 4.286-1.247 9.362.338.264.083.411.363.328.627-.066.213-.263.35-.476.35zm22.73 4.663c.148 0 .294-.065.393-.19.171-.217.134-.531-.083-.702-.162-.127-4.02-3.12-10.648-2.605-.275.021-.481.261-.46.536.022.275.257.501.537.46 6.233-.474 9.915 2.366 9.951 2.395.093.07.202.106.31.106zm-8.868-4.663c.049 0 .1-.007.149-.022 4.79-1.497 8.737-.347 8.777-.336.265.081.543-.07.623-.335.079-.265-.071-.543-.335-.622-.173-.052-4.286-1.247-9.362.338-.264.083-.411.363-.328.627.066.213.263.35.476.35z',
          }),
          h('path', {
            fill: '#2f3540',
            d: 'M24.736 30.898c-.097-.258-.384-.392-.643-.294-.552.206-1.076.311-1.559.311-1.152 0-1.561-.306-2.033-.659-.451-.338-.956-.715-1.99-.803v-2.339c0-.276-.224-.5-.5-.5s-.5.224-.5.5v2.373c-.81.115-1.346.439-1.816.743-.568.367-1.059.685-2.083.685-.482 0-1.006-.104-1.558-.311-.258-.095-.547.035-.643.294-.097.259.035.547.293.644.664.247 1.306.373 1.907.373 1.319 0 2.014-.449 2.627-.845.524-.339.98-.631 1.848-.635.992.008 1.358.278 1.815.621.538.403 1.147.859 2.633.859.601 0 1.244-.126 1.908-.373.259-.097.391-.385.294-.644z',
          }),
          h('path', {
            fill: '#d9556b',
            d: 'M19.4 24.807h-2.8c-.64 0-1.163.523-1.163 1.163 0 .639.523 1.163 1.163 1.163h.237v.345c0 .639.523 1.163 1.163 1.163s1.163-.523 1.163-1.163v-.345h.237c.639 0 1.163-.523 1.163-1.163s-.524-1.163-1.163-1.163z',
          }),
          h('path', {
            fill: '#d98a2b',
            d: 'M18.022 17.154c-.276 0-.5-.224-.5-.5V8.37c0-.276.224-.5.5-.5s.5.224.5.5v8.284c0 .277-.223.5-.5.5zM21 15.572c-.276 0-.5-.224-.5-.5 0-2.882 1.232-5.21 1.285-5.308.13-.244.435-.334.677-.204.243.13.334.433.204.677-.012.021-1.166 2.213-1.166 4.835 0 .276-.224.5-.5.5zm-6 0c-.276 0-.5-.224-.5-.5 0-2.623-1.155-4.814-1.167-4.835-.13-.244-.038-.546.205-.677.242-.131.545-.039.676.204.053.098 1.285 2.426 1.285 5.308.001.276-.223.5-.499.5z',
          }),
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
        children,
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
      const tail =
        'M36.5 39.6C40 39.6 40.4 32 44 32';
      return h(
        'div',
        null,
        h(
          'div',
          { className: 'tcr-wire', 'data-state': state, 'aria-hidden': 'true' },
          h(
            'svg',
            { className: 'tcr-wire-cat', viewBox: '0 0 44 64', fill: 'none' },
            h('g', { fill: 'currentColor' },
              h('path', { d: 'M18.4 16.2 16.6 8.4l7 3.5Z' }),
              h('path', { d: 'M33.6 16.2 35.4 8.4l-7 3.5Z' }),
              h('path', { d: 'M17.8 27.4c-3.1 4.2-4.8 9.2-4.8 13.9 0 2.5 1.7 4 4.2 4h17.6c2.5 0 4.2-1.5 4.2-4 0-4.7-1.7-9.7-4.8-13.9Z' }),
            ),
            h('circle', { cx: 26, cy: 21.4, r: 8.4, fill: 'currentColor', stroke: 'var(--tcr-paper)', strokeWidth: 2.2 }),
            h('path', { className: 'tcr-wire-path', d: tail }),
          ),
          h(
            'div',
            { className: 'tcr-wire-seg' },
            h(
              'svg',
              { viewBox: '0 0 600 24', preserveAspectRatio: 'none' },
              h('path', {
                className: 'tcr-wire-path',
                d: 'M0 12C34 12 52 10.6 86 10.6S140 13.4 174 13.4S228 10.6 262 10.6S316 13.4 350 13.4S404 10.6 438 10.6S492 13.4 526 13.4S580 12 600 12',
              }),
            ),
          ),
          h(
            'svg',
            { className: 'tcr-wire-device', viewBox: '0 0 34 64', fill: 'none' },
            h('path', { className: 'tcr-wire-path', d: 'M0 32H5' }),
            h('rect', { x: 5, y: 24, width: 24, height: 16, rx: 4, stroke: 'currentColor', strokeWidth: 2 }),
            h('path', { d: 'M12 40v3.5h10V40', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' }),
          ),
        ),
        h(
          'div',
          { className: 'tcr-wire-labels', 'aria-hidden': 'true' },
          h('span', null, t('wireLocal')),
          h('span', null, t('wireClient')),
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
            title,
            isOverridden ? h('span', { className: 'tcr-override-dot', title: t('overrideHint'), 'aria-hidden': 'true' }) : null,
          ),
          h('span', { className: 'tcr-drawer-summary' }, summary),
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
          snapshot.settings?.hybrid ? h('span', { className: 'tcr-pqchip' }, t('pqOnChip')) : null,
          h(
            'div',
            { className: 'tcr-hero-actions' },
            running
              ? h(
                  Button,
                  { disabled: anyBusy, onClick: () => void act('stop', {}, 'noticeStopped') },
                  t('stop'),
                )
              : h(
                  Button,
                  { variant: 'primary', disabled: anyBusy, onClick: () => void act('start', {}, 'noticeStarted') },
                  t('start'),
                ),
            running
              ? h(Button, { disabled: anyBusy, onClick: () => void act('restart', {}, 'noticeRestarted') }, t('restart'))
              : null,
            hasPairing
              ? rotateArmed
                ? h(
                    Button,
                    { variant: 'danger', disabled: anyBusy, onClick: () => void onRotate() },
                    t('rotateArm'),
                  )
                : h(
                    Button,
                    { variant: 'ghost', disabled: anyBusy, onClick: onArmRotate },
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
      if (!pairing) {
        return h(
          'section',
          { className: 'tcr-ticket', 'data-testid': 'ticket', 'aria-label': t('ticketKicker') },
          h(
            'div',
            { className: 'tcr-ticket-empty' },
            h('p', { className: 'tcr-ticket-kicker' }, t('ticketKicker')),
            h('p', { className: 'tcr-ticket-empty-title' }, t('ticketEmpty')),
            tailcatWaiting(snapshot) ? h('p', { className: 'tcr-ticket-empty-body' }, t('ticketWaiting')) : null,
          ),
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
            h('p', { className: 'tcr-ticket-kicker' }, t('ticketKicker')),
            h('span', { className: 'tcr-ticket-label' }, t('addressLabel')),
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
                  { className: 'tcr-ticket-code' },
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
          h(
            'div',
            { className: 'tcr-ticket-side' },
            h('span', { className: 'tcr-seal' }, h(PanelIcon, { size: 30 })),
            h('span', { className: 'tcr-ticket-word' }, t('ticketSealWord')),
            h('span', { className: 'tcr-ticket-number' }, `#${pairing.port ?? '—'}`),
            h('span', { className: 'tcr-barcode', 'aria-hidden': 'true' }),
          ),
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
          h('span', { className: 'tcr-step-num' }, String(number)),
          h('span', { className: 'tcr-step-title' }, title),
          h('span', { className: 'tcr-step-body' }, body),
          extra ?? null,
        );
      return h(
        'section',
        { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
        h('h3', { className: 'tcr-section-title' }, t('stepTitle')),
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
      return h(
        'section',
        { className: 'tcr-install', 'data-testid': 'install-panel' },
        h(
          'div',
          { className: 'tcr-install-head' },
          h(
            'div',
            null,
            h('h3', { className: 'tcr-install-title' }, t('diagProgram')),
            h('p', { className: 'tcr-install-body' }, programLabel),
          ),
          systemFound
            ? h('p', { className: 'tcr-install-body' }, t('installDetectedBody', { version: system.version ?? t('unknown'), path: system.path ?? '' }))
            : null,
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
          h('span', { className: 'tcr-mark', 'aria-hidden': 'true' }, h(CatMark, { size: 34 })),
          h('h2', { className: 'tcr-title' }, t('title')),
          desktop ? h('span', { className: 'tcr-surface' }, t('surfaceDesktop')) : null,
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
        h('section', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } }, h('h3', { className: 'tcr-section-title' }, t('diagFacts')), h(Facts, { items: diagnosticsFacts })),
        h(InstallPanel, { snapshot, t, busy, act }),
        warnings.length > 0
          ? h(Alert, { tone: 'warn', title: t('diagWarnings') }, h('ul', { className: 'tcr-warning-list' }, warnings.map((warning, index) => h('li', { key: index }, warning))))
          : null,
        h(
          'section',
          { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
          h('h3', { className: 'tcr-section-title' }, t('diagRecent')),
          h(Connections, { tailcat, t }),
        ),
        h(
          'section',
          null,
          h('p', { className: 'tcr-hint' }, t('logsHint')),
          h(
            'details',
            { className: 'tcr-log' },
            h('summary', null, t('diagLogs')),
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
