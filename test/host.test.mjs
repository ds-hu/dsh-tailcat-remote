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
  assert.deepEqual(plugin.inject, ['connection', 'webServer', 'subprocess']);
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

  for (const file of ['index.js', 'client.js', 'src', 'vendor', 'locale', 'icon.svg', 'cordis.patch.yml']) {
    assert.equal(manifest.files.includes(file), true, `${file} must be published`);
  }
  assert.equal(manifest.files.includes('test'), false);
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

test('the sidebar row is a Host preference, not a deployment setting', () => {
  const preferences = read('src/preferences.js');
  assert.match(preferences, /sidebarEntry: true/, 'the shortcut is on unless the page turns it off');

  const remote = read('src/remote.js');
  assert.match(remote, /preferences: this\.preferences\.snapshot\(\)/, 'the snapshot carries the switch');
  assert.match(remote, /saveSidebarEntry\(sidebarEntry\)/);

  const control = read('src/control.js');
  assert.match(control, /case 'sidebar'/, 'the panel needs a write path for the switch');

  const config = read('src/config.js');
  assert.equal(config.includes('sidebarEntry'), false, 'the switch is not deployment config');
});

test('the custom DERP map is an optional panel preference and never rotates the key', () => {
  const preferences = read('src/preferences.js');
  assert.match(preferences, /derpMapUrl: ''/, 'the default keeps tailcat’s official map');
  assert.match(preferences, /setDerpMapUrl/);

  const remote = read('src/remote.js');
  assert.match(remote, /derpMapUrl: \(\) => this\.effectiveDerpMapUrl\(\)/, 'tailcat reads the live preference');
  assert.match(remote, /relay: this\.relaySnapshot\(\)/);
  assert.match(remote, /saveDerpMapUrl\(/);
  assert.match(remote, /await this\.tailcat\.restart\(\)/, 'a running tunnel restarts to read the new map');

  const control = read('src/control.js');
  assert.match(control, /case 'derpMap'/);

  const client = read('client.js');
  assert.match(client, /TAILCAT_DERPMAP_URL=/);
  assert.match(client, /relayStableHint/);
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
  assert.match(client, /tcr-title-row/);
  assert.match(client, /tcr-wire-label/);
  assert.match(client, /tcr-desktop-hint/);
  assert.equal(client.includes('dsh web'), false, 'session-expiry copy must not name one profile');
});

test('the vendored QR generator keeps its MIT notice and exports the generator', () => {
  const vendor = read('vendor/qrcode.mjs');
  assert.match(vendor, /MIT license/);
  assert.match(vendor, /Kazuhiko Arase/);
  assert.match(vendor, /export \{ qrcode \}/);
});

test('the panel exposes the tailcat server settings through one validated action', () => {
  const control = read('src/control.js');
  assert.match(control, /case 'settings'/);
  assert.match(control, /saveSettings\(body\.settings\)/);
  assert.match(control, /rotateAddress\(body\.region\)/);

  const remote = read('src/remote.js');
  assert.match(remote, /settings: \(\) => this\.effectiveSettings\(\)/);
  assert.match(remote, /saveSettings\(patch\)/);
  assert.match(remote, /restoreSettings\(previousOverrides\)/);
  assert.match(remote, /settings: this\.settingsSnapshot\(\)/);

  const settings = read('src/settings.js');
  assert.match(settings, /SETTING_KEYS/);
  assert.match(settings, /extraTargets/);
  assert.match(settings, /settingsChangeAddress/);

  const client = read('client.js');
  assert.match(client, /navOverview/);
  assert.match(client, /navDiagnostics/);
  assert.match(client, /PAGE_META/);
  assert.match(client, /act\('settings'/);
  assert.match(client, /initialPage/);
});
