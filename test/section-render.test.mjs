// The section is plain React.createElement code that only runs in a browser.
// This suite renders it with a tiny hook runtime against the documented
// snapshot, proving that the three rooms mount, that the pairing ticket and the
// post-quantum warning are present, and that the Settings drawers stay folded
// until the owner opens one. It does not judge pixels.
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
  plugin: { name: '@ds-hu/dsh-tailcat-remote', version: '0.5.0' },
  now: '2026-11-24T16:22:50.998Z',
  web: { protocol: 'http:', port: 3080 },
  surface: { profile: 'web' },
  config: { binaryPath: 'tailcat', port: 13080, listen: 'socket', addressMode: 'stable', customDerpMap: false },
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
  const cell = (at, tag, make) => {
    const box = hooks.cells[at];
    if (!box || box.tag !== tag) hooks.cells[at] = { tag, ...make() };
    return hooks.cells[at];
  };
  const react = {
    createElement(type, props, ...children) {
      const element = { type, props: props ?? {}, children };
      if (typeof type === 'function') {
        const childrenProp = children.length === 0 ? undefined : children.length === 1 ? children[0] : children;
        return type({ ...element.props, children: childrenProp });
      }
      return element;
    },
    useState(initial) {
      const at = hooks.order++;
      const box = cell(at, 'state', () => ({ value: typeof initial === 'function' ? initial() : initial }));
      const set = (next) => {
        const value = typeof next === 'function' ? next(box.value) : next;
        if (Object.is(value, box.value)) return;
        box.value = value;
        hooks.dirty = true;
      };
      return [box.value, set];
    },
    useCallback(callback, deps) {
      const box = cell(hooks.order++, 'callback', () => ({ callback, deps: null }));
      if (box.deps === null || !sameDeps(box.deps, deps ?? [])) {
        box.callback = callback;
        box.deps = deps ?? [];
      }
      return box.callback;
    },
    useMemo(factory, deps) {
      const box = cell(hooks.order++, 'memo', () => ({ value: undefined, deps: null }));
      if (box.deps === null || !sameDeps(box.deps, deps ?? [])) {
        box.value = factory();
        box.deps = deps ?? [];
      }
      return box.value;
    },
    useRef(initial) {
      const box = cell(hooks.order++, 'ref', () => ({ current: initial ?? null }));
      return box;
    },
    useEffect(callback, deps) {
      const box = cell(hooks.order++, 'effect', () => ({ deps: null }));
      if (box.deps !== null && sameDeps(box.deps, deps ?? [])) return;
      box.deps = deps ?? [];
      hooks.effects.push(callback);
    },
  };
  return { react, hooks };
}

async function render(component, props, hooks) {
  let tree;
  for (let pass = 0; pass < 20; pass += 1) {
    hooks.order = 0;
    hooks.effects = [];
    hooks.dirty = false;
    tree = component(props);
    for (const effect of hooks.effects) effect();
    await new Promise((resolve) => setImmediate(resolve));
    if (!hooks.dirty) return tree;
  }
  throw new Error('the section did not settle after 20 render passes');
}

/** Resolves local components into host elements and primitives, in document order. */
function flatten(node, out = []) {
  if (node === null || node === undefined || node === false) return out;
  if (Array.isArray(node)) {
    node.forEach((child) => flatten(child, out));
    return out;
  }
  if (typeof node !== 'object') {
    out.push(node);
    return out;
  }
  if (typeof node.type === 'function') {
    const children = node.children.length === 0 ? undefined : node.children.length === 1 ? node.children[0] : node.children;
    return flatten(node.type({ ...node.props, children }), out);
  }
  out.push(node);
  (node.children ?? []).forEach((child) => flatten(child, out));
  return out;
}

function find(tree, predicate) {
  return flatten(tree).find((node) => typeof node === 'object' && node !== null && predicate(node));
}

function byTestId(tree, id) {
  return find(tree, (node) => node.props?.['data-testid'] === id);
}

function byClass(tree, name) {
  return find(tree, (node) => String(node.props?.className ?? '').split(/\s+/).includes(name));
}

function textOf(tree) {
  return flatten(tree)
    .filter((node) => typeof node === 'string' || typeof node === 'number')
    .join('\n');
}

function click(tree, predicate) {
  const node = find(tree, predicate);
  assert.ok(node, 'the control exists');
  assert.equal(typeof node.props.onClick, 'function', 'the control has a click handler');
  node.props.onClick({ preventDefault() {}, currentTarget: node });
}

/** Looks for a literal string inside a host element's children without resolving components. */
function containsText(node, needle) {
  if (typeof node === 'string' || typeof node === 'number') return String(node).includes(needle);
  if (Array.isArray(node)) return node.some((child) => containsText(child, needle));
  if (node && typeof node === 'object' && node.children) return node.children.some((child) => containsText(child, needle));
  return false;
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
    let tree = await render(section.component, { t, initialPage }, hooks);
    return {
      tree: () => tree,
      async rerender() {
        tree = await render(section.component, { t, initialPage }, hooks);
        return tree;
      },
      missingKeys: face.missingKeys,
      text: () => textOf(tree),
    };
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
    return { tree, text: textOf(tree) };
  } finally {
    globalThis.fetch = previous.fetch;
    if (previous.document === undefined) delete globalThis.document;
    else globalThis.document = previous.document;
    globalThis.setInterval = previous.setInterval;
  }
}

const okResponse = (body) => async () => ({ ok: true, status: 200, json: async () => body });

test('the overview renders three rooms, the live status, the ticket and the warning', async () => {
  const view = await renderSection(okResponse(snapshot));
  const text = view.text();

  assert.ok(text.includes('远程访问'), 'the section carries its heading');
  assert.ok(text.includes('总览'), 'the room strip names the overview');
  assert.ok(text.includes('设置'), 'the room strip names the settings');
  assert.ok(text.includes('诊断'), 'the room strip names the diagnostics');
  assert.ok(byTestId(view.tree(), 'room-overview'), 'the overview panel is mounted');
  assert.ok(byTestId(view.tree(), 'room-settings'), 'the settings panel is mounted');
  assert.ok(byTestId(view.tree(), 'room-diagnostics'), 'the diagnostics panel is mounted');

  const nav = flatten(view.tree()).filter((node) => node?.props?.role === 'tab');
  assert.equal(nav.length, 3, 'the room strip is a three-tab list');
  assert.deepEqual(nav.map((node) => node.props['aria-selected']), ['true', 'false', 'false']);

  assert.ok(text.includes('在线'), 'the live phase is visible');
  assert.ok(text.includes('经由 Tokyo 304 中继'), 'the relay region is part of the status sentence');
  assert.ok(text.includes('配对票根'), 'the ticket is the first job');
  assert.ok(text.includes('******************'), 'the address starts masked');
  assert.ok(text.includes('tailcat forward tc0123456789abcdef 18080:13080'), 'the forward command is visible');
  assert.ok(text.includes('本机 Harness'), 'the wire names this end');
  assert.ok(text.includes('客户端'), 'the wire names the paired end');
  assert.ok(byClass(view.tree(), 'tcr-wire'), 'the tail line renders');
  assert.equal(byClass(view.tree(), 'tcr-qr-plate'), undefined, 'the QR code stays opt-in');

  assert.ok(text.includes('显示二维码'), 'the QR action is visible on the ticket');
  assert.ok(text.indexOf('显示二维码') < text.indexOf('手动转发'), 'the QR row sits above the manual command');
  assert.ok(text.includes('手动连接：在客户端运行 tailcat forward'), 'the manual path stays explained');

  assert.ok(text.includes('您目前还没有开启后量子时代加密'), 'the post-quantum warning uses the exact title');
  assert.ok(byTestId(view.tree(), 'pq-warning'), 'the warning is marked for the screenshot pass');
  assert.ok(text.includes('安装 Easy DSH'), 'the client steps recommend Easy DSH');
  assert.ok(text.includes('下载 Easy DSH'));
  assert.ok(text.includes('扫码或粘贴地址'));
  assert.ok(text.includes('打开 Harness'));
  const download = flatten(view.tree()).find((node) => node?.type === 'a' && node.props?.href === 'https://github.com/ds-hu/easy-dsh/releases');
  assert.ok(download, 'the recommended client links to its releases');
  assert.deepEqual([...view.missingKeys], [], 'every translation key exists');
});

test('the ticket reveals the QR code on request', async () => {
  const view = await renderSection(okResponse(snapshot));
  assert.equal(byClass(view.tree(), 'tcr-qr-plate'), undefined);

  const qrToggle = find(view.tree(), (node) => node.type === 'button' && containsText(node, '显示二维码'));
  assert.ok(qrToggle, 'the stub exposes the QR switch');
  qrToggle.props.onClick({});
  await view.rerender();
  assert.ok(byClass(view.tree(), 'tcr-qr-plate'), 'the QR plate appears');
});

test('the post-quantum call to action opens the access drawer', async () => {
  const view = await renderSection(okResponse(snapshot));
  const cta = find(view.tree(), (node) => node.type === 'button' && containsText(node, '去开启'));
  assert.ok(cta, 'the warning has an action');
  cta.props.onClick({});
  await view.rerender();

  const access = byTestId(view.tree(), 'drawer-access');
  assert.ok(access, 'the access drawer exists');
  assert.equal(access.props['data-open'], 'true', 'opening the CTA expands the access drawer');
  assert.equal(byTestId(view.tree(), 'room-settings').props.hidden, false, 'the settings room is selected');
});

test('the settings room lists five folded drawers with live summaries', async () => {
  const view = await renderSection(okResponse(snapshot), 'settings');
  const tree = view.tree();
  const text = view.text();

  assert.ok(text.includes('带琥珀点的字段由面板覆盖'), 'the override legend is stated once');
  const ids = ['tunnel', 'relay', 'address', 'access', 'automation'];
  for (const id of ids) {
    const drawer = byTestId(tree, `drawer-${id}`);
    assert.ok(drawer, `the ${id} drawer exists`);
    assert.equal(drawer.props['data-open'], 'false', `the ${id} drawer starts folded`);
  }
  assert.ok(text.includes('保存密钥 dsh-tailcat，虚拟端口 13080'), 'the tunnel summary names the current key');
  assert.ok(text.includes('官方中继'), 'the relay summary names the default relay');
  assert.ok(text.includes('自动选择区域'), 'the address summary names the region mode');
  assert.ok(text.includes('不限制客户端，PSK 开启，经典加密'), 'the access summary keeps the PQ state honest');
  assert.ok(text.includes('随 Host 自动启动，崩溃后重启'), 'the automation summary is a sentence');
  assert.equal(flatten(tree).filter((node) => node?.props?.role === 'switch').length, 0, 'no switch is mounted before a drawer opens');
});

test('opening the tunnel drawer mounts its fields and one save bar', async () => {
  const view = await renderSection(okResponse(snapshot), 'settings');
  const head = find(view.tree(), (node) => node.props?.['aria-controls'] === 'tcr-drawer-body-tunnel');
  assert.ok(head, 'the tunnel drawer has a header button');
  head.props.onClick({});
  await view.rerender();

  const text = view.text();
  assert.ok(text.includes('地址模式'), 'the address mode field is mounted');
  assert.ok(text.includes('密钥名'), 'the key name field is mounted');
  assert.ok(text.includes('额外端口映射'), 'the extra target editor is mounted');
  assert.ok(byClass(view.tree(), 'tcr-savebar'), 'the drawer owns its save bar');
  assert.ok(text.includes('保存后会重启隧道'), 'the save impact is stated before saving');
});

test('the diagnostics room keeps facts, the installer, history and logs', async () => {
  const view = await renderSection(okResponse(snapshot), 'diagnostics');
  const text = view.text();

  assert.ok(text.includes('运行事实'));
  assert.ok(text.includes('本机接入点'));
  assert.ok(text.includes('Unix socket /home/you/.dsh/tailcat-remote.sock'));
  assert.ok(text.includes('偏好文件'));
  assert.ok(text.includes('tailcat 程序'));
  assert.ok(text.includes('已检测到 tailcat'));
  assert.ok(text.includes('最近连接'));
  assert.ok(text.includes('还没有连接记录。'));
  assert.ok(text.includes('日志'));
  const details = flatten(view.tree()).filter((node) => node?.type === 'details');
  assert.equal(details.length, 1, 'the log tail stays folded');
  assert.equal(details[0].props.open, undefined, 'the log details is closed');
});

test('the steps mention the allow-list only when it is enforced', async () => {
  const plain = await renderSection(okResponse(snapshot));
  assert.equal(plain.text().includes('白名单已开启'), false);

  const guarded = JSON.parse(JSON.stringify(snapshot));
  guarded.devices = { ...guarded.devices, allow: ['ssh-ed25519 AAAA test'], enforced: true, count: 1 };
  const view = await renderSection(okResponse(guarded));
  assert.ok(view.text().includes('白名单已开启'), 'the client is told to publish its key first');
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

  assert.ok(view.text().includes('TAILCAT_DERPMAP_URL=https://relay.example/derpmap.json'));
});

test('the desktop profile keeps its badge and tray note', async () => {
  const view = await renderSection(okResponse({ ...snapshot, surface: { profile: 'desktop' } }));

  assert.ok(view.text().includes('桌面版'));
  assert.ok(view.text().includes('系统托盘'));
  assert.ok(view.text().includes('从托盘退出会断开隧道'));
});

test('the page behind the sidebar row owns the scroll the section refuses', async () => {
  const view = await renderPage(okResponse(snapshot));

  assert.equal(view.tree.type, 'div');
  assert.equal(view.tree.props.className, 'tcr-page');
  assert.ok(textOf(view.tree).includes('远程访问'));
});

test('a failing read renders the unavailable alert instead of a blank section', async () => {
  const view = await renderSection(async () => {
    throw new Error('sidecar unreachable');
  });

  assert.ok(view.text().includes('读取不到远程访问状态'));
  assert.ok(view.text().includes('sidecar unreachable'));
  assert.ok(view.text().includes('重试'));
});

test('the first paint shows the reading state before any snapshot arrives', async () => {
  const view = await renderSection(() => new Promise(() => {}));
  assert.ok(view.text().includes('正在读取远程访问状态…'));
});
