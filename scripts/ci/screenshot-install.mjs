/**
 * Capture the managed-install path on a Harness whose PATH has no tailcat.
 *
 * The plugin is expected to stay usable without a working binary: the overview
 * explains what is missing and the diagnostics room owns the installer, so this
 * run proves the two surfaces agree instead of showing a bare error page.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { LABELS, enterRemotePage, openRoom, settingsDialog } from './page.mjs';

const url = process.env.DSH_INSTALL_URL;
if (!url) throw new Error('DSH_INSTALL_URL is required');

const outDir = path.resolve('docs/screenshots');
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 1300 },
  deviceScaleFactor: 2,
  locale: 'zh-CN',
  colorScheme: 'light',
});
const page = await context.newPage();
page.setDefaultTimeout(30_000);
page.on('console', (message) => {
  if (message.type() === 'error') console.log('[browser:error]', message.text());
});
page.on('pageerror', (error) => console.log('[pageerror]', error.message));

try {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await enterRemotePage(page);

  // The banner waits for the first poll that notices the missing binary.
  await page.getByText(LABELS.installMissing, { exact: false }).first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(600);
  await settingsDialog(page).screenshot({ path: path.join(outDir, '13-install-banner.png') });
  console.log('captured 13-install-banner.png');

  await openRoom(page, LABELS.roomDiagnostics);
  const panel = settingsDialog(page).locator('[data-testid="install-panel"]').first();
  await panel.waitFor({ timeout: 10_000 });
  await panel.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await panel.screenshot({ path: path.join(outDir, '14-install-panel.png') });
  console.log('captured 14-install-panel.png');
} catch (error) {
  await page.screenshot({ path: path.join(outDir, 'debug-install.png') });
  console.error(await page.locator('body').innerText());
  throw error;
} finally {
  await browser.close();
}

console.log('install screenshots written to', outDir);
