// The section is plain React.createElement code that only runs in a browser.
// This suite renders it with a tiny hook runtime against the documented
// snapshot, proving that every channel mounts, that the console keeps one
// scroll owner, and that diagnostics start folded. It does not judge pixels.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NS, applyPlugin, flush } from './helpers/client-harness.mjs';

const settings = {
  addressMode: 'stable',
  keyName: 'dsh-tailcat',
  regionMode: 'auto',
  regionValue: '',
  psk: true,
  hybrid: false,
  fullAddress: false,
  verbose: false,
  logAccess: true,
  autoStart: true,
  restartEnabled: true,
  maxRestartAttempts: 10,
  restartBaseDelayMs: 500,
  restartMaxDelayMs: 30_000,
  extraTargets: [],
  sources: {
    addressMode: 'config',
    keyName: 'config',
    regionMode: 'config',
    regionValue: 'config',
    psk: 'config',
    hybrid: 'config',
    fullAddress: 'config',
    verbose: 'config',
    logAccess: 'config',
    autoStart: 'config',
    restartEnabled: 'config',
    maxRestartAttempts: 'config',
    restartBaseDelayMs: 'config',
    restartMaxDelayMs: 'config',
    extraTargets: 'config',
  },
};

const snapshot = {
  ok: true,
  plugin: { name: '@ds-hu/dsh-tailcat-remote', version: '0.4.0' },
  now: '2026-11-24T16:22:50.998Z',
  web: { protocol: 'http:', port: 3080 },
  surface: { profile: 'web' },
  config: { binaryPath: 'tailcat', port: 13080, listen: 'socket', addressMode: 'stable' },
  settings,
  relay: {
    mapUrl: '',
    custom: false,
    source: 'default',
    insecure: false,
    fullAddress: false,
    needsClientMap: false,
    clientEnv: '',
  },
  door: {
    phase: 'listening',
    listening: true,
    mode: 'socket',
    socketPath: '/home/you/.dsh/tailcat-remote.sock',
    port: null,
    target: { host: '127.0.0.1', port: 3080 },
    lastError: null,
  },
  tailcat: {
    phase: 'online',
    desired: true,
    address: 'tc0123456789abcdef',
    keyMode: 'saved',
    keyName: 'dsh-tailcat',
    addressMode: 'stable',
    port: 13080,
    listen: 'socket',
    endpoint: { mode: 'socket', socketPath: '/home/you/.dsh/tailcat-remote.sock' },
    region: { id: 304, name: 'Tokyo' },
    settings,
    binary: { requested: 'tailcat', resolved: '/usr/local/bin/tailcat', source: 'path', version: 'v0.8.0', error: null },
    restarts: 0,
    lastError: null,
    lastExit: null,
    warnings: [],
    stderrTail: [],
    recent: [],
    refusals: 0,
    startedAt: '2026-11-24T16:22:00.000Z',
    onlineAt: '2026-11-24T16:22:02.000Z',
    nextRestartAt: null,
  },
  installer: {
    supported: true,
    method: 'archive',
    platform: 'linux',
    arch: 'x64',
    version: '0.8.0',
    installed: false,
    installedVersion: null,
    installedAt: null,
    source: null,
    binaryPath: '/home/you/.dsh/tailcat-remote/bin/tailcat',
    asset: 'tailcat_0.8.0_linux_amd64.tar.gz',
    command: null,
    manualUrl: 'https://github.com/tailscale/tailcat#install',
    busy: false,
    phase: 'idle',
    progress: null,
    error: null,
    system: { status: 'found', path: '/usr/local/bin/tailcat', version: 'v0.8.0', compatible: true, checkedAt: '2026-11-24T16:22:01.000Z' },
  },
  devices: { allow: [], enforced: false, count: 0, file: '/home/you/.dsh/tailcat-remote/devices.json', updatedAt: null, warnings: [] },
  preferences: {
    sidebarEntry: true,
    derpMapUrl: '',
    settings: {},
    file: '/home/you/.dsh/tailcat-remote/preferences.json',
    updatedAt: null,
    warnings: [],
  },
  pairing: {
    address: 'tc0123456789abcdef',
    port: 13080,
    localPort: 18080,
    command: 'tailcat forward tc0123456789abcdef 18080:13080',
    qr: { version: 1, size: 2, rows: ['10', '01'] },
  },
  safety: { allowListEnforced: false, rotateRevokesBrowserSessions: false },
};

function createReact() {
  const hooks = { order: 0, cells: [], effects: [], dirty: false };
  const sameDeps = (left, right) => left.length === right.length && left.every((dep, index) => Object.is(dep, right[index]));
  const cell = (at, make) => {
    if (!hooks.cells[at]) hooks.cells[at] = make();
    return hooks.cells[at];
  };
  const react = {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children };
    },
    useState(initial) {
      const at = hooks.order++;
      const box = cell(at, () => ({ value: typeof initial === 'function' ? initial() : initial }));
      const set = (next) => {
        const value = typeof next === 'function' ? next(box.value) : next;
        if (Object.is(value, box.value)) return;
        box.value = value;
        hooks.dirty = true;
      };
      return [box.value, set];
    },
    useCallback(callback, deps) {
      const box = cell(hooks.order++, () => ({ callback, deps: null }));
      if (box.deps === null || !sameDeps(box.deps, deps ?? [])) {
        box.callback = callback;
        box.deps = deps ?? [];
      }
      return box.callback;
    },
    useMemo(factory, deps) {
      const box = cell(hooks.order++, () => ({ value: undefined, deps: null }));
      if (box.deps === null || !sameDeps(box.deps, deps ?? [])) {
        box.value = factory();
        box.deps = deps ?? [];
      }
      return box.value;
    },
    useEffect(callback, deps) {
      const box = cell(hooks.order++, () => ({ deps: null }));
      if (box.deps !== null && sameDeps(box.deps, deps ?? [])) return;
      box.deps = deps ?? [];
      hooks.effects.push(callback);
    },
  };
  return { react, hooks };
}

async function render(component, props, hooks) {
  let tree;
  for (let pass = 0; pass < 12; pass += 1) {
    hooks.order = 0;
    hooks.effects = [];
    hooks.dirty = false;
    tree = component(props);
    for (const effect of hooks.effects) effect();
    await new Promise((resolve) => setImmediate(resolve));
    if (!hooks.dirty) return tree;
  }
  throw new Error('the section did not settle after 12 render passes');
}

function inspect(tree) {
  const text = [];
  const tags = [];
  const classNames = [];
  const opened = [];
  const visit = (node) => {
    if (node === null || node === undefined || node === false) return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (typeof node === 'string' || typeof node === 'number') {
      text.push(String(node));
      return;
    }
    if (typeof node.type === 'function') {
      const children = node.children.length === 0 ? undefined : node.children.length === 1 ? node.children[0] : node.children;
      visit(node.type({ ...node.props, children }));
      return;
    }
    tags.push(node.type);
    classNames.push(node.props?.className ?? '');
    if (node.type === 'details') opened.push(node.props?.open === true);
    (node.children ?? []).forEach(visit);
  };
  visit(tree);
  return { text: text.join('\n'), tags, classNames, opened };
}

async function renderSection(respond, initialPage = 'overview') {
  const { react, hooks } = createReact();
  const face = applyPlugin({ react, fetch: respond });
  const section = face.registrations.find(({ options }) => options.name === 'settings.section');
  const t = face.translator(NS);
  const previous = {
    fetch: globalThis.fetch,
    document: globalThis.document,
    setInterval: globalThis.setInterval,
  };
  globalThis.fetch = respond;
  globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
  globalThis.setInterval = () => 1;
  try {
    const tree = await render(section.component, { t, initialPage }, hooks);
    return inspect(tree);
  } finally {
    globalThis.fetch = previous.fetch;
    if (previous.document === undefined) delete globalThis.document;
    else globalThis.document = previous.document;
    globalThis.setInterval = previous.setInterval;
  }
}

async function renderPage(respond) {
  const { react, hooks } = createReact();
  const face = applyPlugin({ react, fetch: respond });
  await flush();
  const page = face.registrations.find(({ options }) => options.name === 'main');
  assert.ok(page, 'the page is registered whether or not the shortcut row is on');
  const t = face.translator(NS);
  const previous = {
    fetch: globalThis.fetch,
    document: globalThis.document,
    setInterval: globalThis.setInterval,
  };
  globalThis.fetch = respond;
  globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
  globalThis.setInterval = () => 1;
  try {
    const tree = await render(page.component, { t }, hooks);
    return inspect(tree);
  } finally {
    globalThis.fetch = previous.fetch;
    if (previous.document === undefined) delete globalThis.document;
    else globalThis.document = previous.document;
    globalThis.setInterval = previous.setInterval;
  }
}

const okResponse = (body) => async () => ({ ok: true, status: 200, json: async () => body });

test('the overview renders the console, wire and pairing without a card stack', async () => {
  const view = await renderSection(okResponse(snapshot));

  assert.ok(view.text.includes('远程访问'), 'the section carries its heading');
  assert.ok(view.classNames.includes('tcr-statusbar'), 'the live status strip renders');
  assert.ok(view.classNames.includes('tcr-console'), 'the console groups the channels and pages');
  assert.ok(view.classNames.includes('tcr-channels'), 'the channel navigation renders');
  assert.equal(view.classNames.filter((name) => name === 'tcr-channel').length, 6, 'six channels are present');
  assert.ok(view.text.includes('配对这台 Harness'), 'pairing is still the first job');
  assert.ok(view.text.includes('本机 Harness'), 'the wire names this end');
  assert.ok(view.text.includes('客户端设备'), 'the wire names the paired end');
  assert.ok(view.text.includes('运行中'), 'the live phase is visible');
  assert.ok(view.classNames.includes('tcr-hero'), 'the wire remains the one rich object');
  assert.ok(view.classNames.includes('tcr-wire'), 'the wire itself renders');
  assert.ok(view.text.includes('Tokyo (304)'), 'the relay region is visible');
  assert.equal(view.text.includes('在侧边栏显示入口'), false, 'the sidebar switch lives on the automation page, not here');
  assert.equal(view.classNames.some((name) => name.includes('tcr-qr-wrap')), false, 'the QR code stays opt-in');
  assert.equal(view.classNames.includes('tcr-page'), false, 'the section itself owns no page frame');
  assert.equal(view.classNames.some((name) => name.includes('tcr-card')).valueOf(), true, 'pairing still sits on a card');
});

test('the tunnel page exposes key mode, key name, port and extra mappings', async () => {
  const view = await renderSection(okResponse(snapshot), 'tunnel');

  assert.ok(view.text.includes('隧道与身份'));
  assert.ok(view.text.includes('密钥模式'));
  assert.ok(view.text.includes('保存密钥名称'));
  assert.ok(view.text.includes('虚拟端口'));
  assert.ok(view.text.includes('额外端口'));
  assert.ok(view.text.includes('配置文件'), 'each field says whether the profile or the panel supplied it');
  assert.ok(view.classNames.includes('tcr-sheet'), 'settings live on one sheet, not a card pile');
  assert.ok(view.classNames.includes('tcr-savebar'), 'the page has one save bar');
});

test('the relay page exposes map, address format and rotation region', async () => {
  const view = await renderSection(okResponse(snapshot), 'relay');

  assert.ok(view.text.includes('中继与地址'));
  assert.ok(view.text.includes('自定义 DERP map URL'));
  assert.ok(view.text.includes('地址格式'));
  assert.ok(view.text.includes('下次更换地址的区域'));
  assert.ok(view.text.includes('自动选择最近区域'));
  assert.ok(view.text.includes('更换地址并应用区域'));
  assert.equal(view.text.includes('TAILCAT_DERPMAP_URL='), false, 'no client map is needed without a custom map');
});

test('the security page exposes allow-list, PSK, hybrid and logs', async () => {
  const view = await renderSection(okResponse(snapshot), 'security');

  assert.ok(view.text.includes('访问与凭据'));
  assert.ok(view.text.includes('设备白名单'));
  assert.ok(view.text.includes('预共享密钥'));
  assert.ok(view.text.includes('混合后量子握手'));
  assert.ok(view.text.includes('记录访问'));
  assert.ok(view.text.includes('详细日志'));
  assert.ok(view.classNames.some((name) => name.includes('tcr-switch')), 'the credentials render as switches');
});

test('the automation page exposes startup, retry policy and the sidebar switch', async () => {
  const view = await renderSection(okResponse(snapshot), 'automation');

  assert.ok(view.text.includes('自动化'));
  assert.ok(view.text.includes('Host 启动后自动启动隧道'));
  assert.ok(view.text.includes('异常退出后自动重启'));
  assert.ok(view.text.includes('最大连续重启次数'));
  assert.ok(view.text.includes('侧边栏入口'));
  assert.ok(view.classNames.some((name) => name.includes('tcr-switch-on')), 'the stored sidebar preference shows on');
});

test('the diagnostics page starts with both detail blocks folded', async () => {
  const view = await renderSection(okResponse(snapshot), 'diagnostics');

  assert.ok(view.text.includes('状态与诊断'));
  assert.ok(view.text.includes('偏好文件'));
  assert.equal(view.tags.filter((tag) => tag === 'details').length, 2);
  assert.deepEqual(view.opened, [false, false]);
});

test('a custom map that clients must repeat renders the client environment variable', async () => {
  const custom = JSON.parse(JSON.stringify(snapshot));
  custom.relay = {
    mapUrl: 'https://relay.example/derpmap.json',
    custom: true,
    source: 'panel',
    insecure: false,
    fullAddress: false,
    needsClientMap: true,
    clientEnv: 'TAILCAT_DERPMAP_URL=https://relay.example/derpmap.json',
  };
  custom.preferences.derpMapUrl = custom.relay.mapUrl;

  const view = await renderSection(okResponse(custom));

  assert.ok(view.text.includes('客户端还要设置'));
  assert.ok(view.text.includes('TAILCAT_DERPMAP_URL=https://relay.example/derpmap.json'));
});

test('a full address does not ask the client for a map', async () => {
  const full = JSON.parse(JSON.stringify(snapshot));
  full.settings = { ...full.settings, fullAddress: true };
  full.tailcat.settings = full.settings;
  full.relay = {
    mapUrl: 'https://relay.example/derpmap.json',
    custom: true,
    source: 'panel',
    insecure: false,
    fullAddress: true,
    needsClientMap: false,
    clientEnv: '',
  };

  const view = await renderSection(okResponse(full));

  assert.ok(view.text.includes('完整地址已内嵌中继，客户端无需额外设置。'));
  assert.equal(view.text.includes('TAILCAT_DERPMAP_URL='), false);
});

test('the desktop profile keeps its badge and tray note', async () => {
  const view = await renderSection(okResponse({ ...snapshot, surface: { profile: 'desktop' } }));

  assert.ok(view.text.includes('桌面版'));
  assert.ok(view.text.includes('系统托盘'));
});

test('the page behind the sidebar row owns the scroll the section refuses', async () => {
  const view = await renderPage(okResponse(snapshot));

  assert.equal(view.tags[0], 'div');
  assert.equal(view.classNames[0], 'tcr-page');
  assert.ok(view.classNames.includes('tcr-page-inner'));
  assert.ok(view.classNames.includes('tcr-section'));
});

test('a failing read renders the unavailable alert instead of a blank section', async () => {
  const view = await renderSection(async () => {
    throw new Error('sidecar unreachable');
  });

  assert.ok(view.text.includes('远程访问不可用'));
  assert.ok(view.text.includes('sidecar unreachable'));
  assert.ok(view.text.includes('重试'));
});

test('the first paint shows the reading state before any snapshot arrives', async () => {
  const view = await renderSection(() => new Promise(() => {}));
  assert.ok(view.text.includes('正在读取远程访问状态…'));
});
