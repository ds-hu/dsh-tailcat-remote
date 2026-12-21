import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as plugin from '../index.js';
import { DEFAULT_LISTEN } from '../src/config.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('the Host entry exports the Loader identity and its service requirements', () => {
  assert.equal(plugin.name, 'dsh-tailcat-remote');
  assert.deepEqual(plugin.inject, ['connection', 'connection.authentication', 'webServer', 'subprocess']);
  assert.equal(typeof plugin.apply, 'function');
  assert.equal(typeof plugin.Config, 'function');
});

test('the Host Config has safe defaults before the Loader validates a row', () => {
  const config = plugin.Config({});
  assert.equal(config.listen, DEFAULT_LISTEN);
  assert.equal(config.addressMode, 'stable');
  assert.equal(config.autoStart, true);
  assert.equal(config.port, 13_080);
});

test('the bundle patch inserts one row with the exported Loader name', () => {
  const patch = read('cordis.patch.yml');
  assert.match(patch, /^- insert:/m);
  assert.match(patch, /id: dsh-tailcat-remote/);
  assert.match(patch, /name: '@ds-hu\/dsh-tailcat-remote'/);
  assert.equal((patch.match(/^    - id: dsh-tailcat-remote$/gm) ?? []).length, 1);
});

test('package.json points the bundle at that patch and ships every runtime file', () => {
  const manifest = JSON.parse(read('package.json'));

  assert.equal(manifest.name, '@ds-hu/dsh-tailcat-remote');
  assert.equal(manifest.type, 'module');
  assert.equal(manifest.main, 'index.js');
  assert.deepEqual(manifest.dsh.bundle.patch, ['./cordis.patch.yml']);
  assert.equal(manifest.dsh.client.platform, 'web');
  assert.equal(manifest.dependencies?.['@deepseek-ai/schemastery'], undefined);
  assert.equal(manifest.peerDependencies['@deepseek-ai/schemastery'].startsWith('^3.'), true);
  assert.equal(manifest.engines.node, '^24.22.3 || >=26.13.1', 'Node matches the supported DSH versions');
  assert.equal(manifest.engines.dsh, '^0.3.0-rc.2', 'the Host declares the DSH compatibility range');

  for (const file of ['index.js', 'client.js', 'src', 'locale', 'icon.png', 'cordis.patch.yml']) {
    assert.equal(manifest.files.includes(file), true, `${file} must be published`);
  }
  assert.equal(manifest.files.includes('test'), false);
  assert.equal(manifest.files.includes('vendor'), false, 'the QR vendor moved to the core package');
});

test('the Host builds on the published tailcat-webui core instead of a private copy', () => {
  const manifest = JSON.parse(read('package.json'));
  assert.match(manifest.dependencies?.['tailcat-webui'] ?? '', /^\^0\.2\.0$/, 'the shared core is a runtime dependency');
  assert.equal(manifest.version, '0.7.0');

  const remote = read('src/remote.js');
  assert.match(remote, /from 'tailcat-webui\/core'/, 'the core is the only source of tailcat runtime');
  assert.match(remote, /createTailcatManager/);
  assert.match(remote, /serveTargetRow/);
  assert.match(remote, /doorMapping\(\)/);

  for (const moved of [
    'src/tailcat.js',
    'src/installer.js',
    'src/settings.js',
    'src/preferences.js',
    'src/devices.js',
    'src/relay.js',
    'src/parse.js',
    'src/serve.js',
    'src/qr.js',
  ]) {
    assert.equal(fs.existsSync(path.join(root, moved)), false, `${moved} moved to the core package`);
  }

  const src = fs.readdirSync(path.join(root, 'src')).sort();
  assert.deepEqual(src, [
    'auth.js',
    'config.js',
    'control.js',
    'door.js',
    'errors.js',
    'paths.js',
    'remote.js',
    'request.js',
    'sidebar.js',
    'surface.js',
  ]);
});

test('every locale document is valid JSON and carries the panel metadata', () => {
  const files = fs.readdirSync(path.join(root, 'locale')).filter((file) => file.endsWith('.json'));
  assert.equal(files.length >= 2, true);

  for (const file of files) {
    const document = JSON.parse(read(path.join('locale', file)));
    assert.equal(typeof document.meta?.title, 'string', `${file} needs meta.title`);
    assert.equal(document.meta.title.length > 0, true);
    assert.equal(typeof document.meta?.description, 'string', `${file} needs meta.description`);
  }
});

test('the client bundle keeps the Settings section and offers the sidebar row as a config choice', () => {
  const client = read('client.js');
  assert.match(client, /__ModuleLoader__\.load/);
  assert.match(client, /id: '@ds-hu\/dsh-tailcat-remote'/);
  assert.match(client, /settings\.section/);
  assert.match(client, /ctx\.slots\.inject\('sidebar\.panellist'/, 'the shortcut row is registered when the preference allows');
  assert.match(client, /ctx\.slots\.inject\('main'/, 'the row needs a main-area page to select');
  assert.match(client, /preferences\?\.sidebarEntry !== false/, 'the read defaults to the documented on state');
  assert.equal(client.includes('<div'), false, 'the client is plain React.createElement, not JSX');
});

test('the sidebar row is a Host preference in its own store, not deployment config', () => {
  const sidebar = read('src/sidebar.js');
  assert.match(sidebar, /sidebarEntry = true/, 'the shortcut is on unless the page turns it off');
  assert.match(sidebar, /const FILE = 'sidebar\.json'/, 'the Host preference must not share the core preferences file');

  const remote = read('src/remote.js');
  assert.match(remote, /preferences: \{ \.\.\.snapshot\.preferences, \.\.\.this\.sidebar\.snapshot\(\) \}/, 'the snapshot carries the switch');
  assert.match(remote, /saveSidebarEntry\(sidebarEntry\)/);

  const control = read('src/control.js');
  assert.match(control, /case 'sidebar'/, 'the panel needs a write path for the switch');

  const config = read('src/config.js');
  assert.equal(config.includes('sidebarEntry'), false, 'the switch is not deployment config');
});

test('the custom DERP map is delegated to the shared core and never rotates the key', () => {
  const remote = read('src/remote.js');
  assert.match(remote, /saveDerpMapUrl\(mapUrl\)/);
  assert.match(remote, /await this\.manager\.saveDerpMapUrl\(mapUrl\)/);

  const control = read('src/control.js');
  assert.match(control, /case 'derpMap'/);
  assert.match(control, /saveDerpMapUrl\(body\.derpMapUrl\)/, 'the control route forwards the edit');

  const client = read('client.js');
  assert.match(client, /TAILCAT_DERPMAP_URL=/);
  assert.match(client, /summaryRelayOfficial/);
});

test('the snapshot carries the running profile as a display-only surface fact', () => {
  const remote = read('src/remote.js');
  assert.match(remote, /import \{ surfaceOf \} from '\.\/surface\.js'/);
  assert.match(remote, /this\.surface = surfaceOf\(ctx\)/);
  assert.match(remote, /surface: this\.surface/);
});

test('the panel labels the desktop profile and explains its tray lifetime', () => {
  const client = read('client.js');
  assert.match(client, /surfaceDesktop: '桌面版'/);
  assert.match(client, /surfaceDesktop: 'Desktop'/);
  assert.match(client, /diagSurface: '运行环境'/);
  assert.match(client, /diagSurface: 'Runtime'/);
  assert.match(client, /tcr-head/);
  assert.match(client, /tcr-wire-labels/);
  assert.match(client, /surfaceHint/);
  assert.equal(client.includes('dsh web'), false, 'session-expiry copy must not name one profile');
});

test('the panel exposes the tailcat server settings through one validated action', () => {
  const control = read('src/control.js');
  assert.match(control, /case 'settings'/);
  assert.match(control, /saveSettings\(body\.settings\)/);
  assert.match(control, /rotateAddress\(body\.region\)/);

  const remote = read('src/remote.js');
  assert.match(remote, /saveSettings\(patch\)/);
  assert.match(remote, /await this\.manager\.saveSettings\(patch\)/);
  assert.match(remote, /^      settings,$/m, 'the snapshot exposes the effective settings');
  assert.match(remote, /validateSettings\(settings\)/);

  const config = read('src/config.js');
  assert.match(config, /extraTargets/);

  const client = read('client.js');
  assert.match(client, /roomOverview/);
  assert.match(client, /roomDiagnostics/);
  assert.match(client, /const ROOMS = \[/);
  assert.match(client, /act\('settings'/);
  assert.match(client, /initialPage/);
});
