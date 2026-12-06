/**
 * Capture the README screenshots for the Night Line console.
 *
 * The desktop shots use the main-area page behind the optional sidebar row, not
 * the 800px Settings dialog: the dialog is a peephole, and a README needs the
 * whole room (hero, ticket, warning, steps) in one frame. The mobile shots use
 * the Settings dialog because that is the only door on a phone.
 *
 * Every shot starts by resetting the console's own scroll container, so an
 * earlier interaction (opening a drawer, scrolling to the log) can never leak
 * into a later frame.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import {
  LABELS,
  assertMaskedAddress,
  dismissModals,
  openDiagnostics,
  openDrawer,
  openRemoteSection,
  openRoom,
  openSidebarPage,
  resetScroll,
  setTheme,
  uiScope,
  waitForShell,
} from './page.mjs';

const url = process.env.DSH_URL;
if (!url) throw new Error('DSH_URL is required');

const outDir = path.resolve('docs/screenshots');
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 2200 },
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

const shot = async (name) => {
  await resetScroll(page);
  await page.waitForTimeout(500);
  // Trim the empty tail below the console: the main-area page is viewport-high,
  // but the section itself is usually shorter, and a README should not carry a
  // thousand pixels of blank paper.
  const height = await page.evaluate(() => {
    const section = document.querySelector('.tcr-page .tcr-section');
    if (!section) return window.innerHeight;
    return Math.max(720, Math.min(window.innerHeight, Math.ceil(section.getBoundingClientRect().bottom + 28)));
  });
  const width = page.viewportSize()?.width ?? 1440;
  await page.screenshot({ path: path.join(outDir, name), clip: { x: 0, y: 0, width, height } });
  console.log('captured', name);
};

try {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await waitForShell(page);
  await dismissModals(page);
  await page.evaluate(() => document.fonts.ready);
  await openSidebarPage(page);

  await setTheme(page, 'light');
  await openRoom(page, LABELS.roomOverview);
  await assertMaskedAddress(page);

  // 01: the calm first screen in one frame.
  await shot('01-overview-light.png');

  // 14: the keeper card, the one place the character appears in the console.
  const keeper = surface.locator('[data-testid="keeper"]').first();
  await keeper.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await keeper.screenshot({ path: path.join(outDir, '14-keeper.png') });
  console.log('captured 14-keeper.png');

  // 02: the ticket alone, the one bold object in the room.
  const surface = await uiScope(page);
  const ticket = surface.locator('[data-testid="ticket"]').first();
  await ticket.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await ticket.screenshot({ path: path.join(outDir, '02-ticket-light.png') });
  console.log('captured 02-ticket-light.png');

  // 03: the QR action sits above the manual forward, so Easy DSH scans first.
  await surface.getByRole('button', { name: LABELS.showQr, exact: true }).first().click();
  await page.waitForTimeout(500);
  await ticket.screenshot({ path: path.join(outDir, '03-qr-light.png') });
  console.log('captured 03-qr-light.png');
  await surface.getByRole('button', { name: LABELS.hideQr, exact: true }).first().click();
  await page.waitForTimeout(300);

  // 04: the post-quantum callout is the only violet object.
  const pq = surface.locator('[data-testid="pq-warning"]').first();
  await pq.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await pq.screenshot({ path: path.join(outDir, '04-pq-warning.png') });
  console.log('captured 04-pq-warning.png');

  // 05: the same room after the owner turns the theme.
  await setTheme(page, 'dark');
  await openRoom(page, LABELS.roomOverview);
  await shot('05-overview-dark.png');

  // 06 + 07: settings, where each drawer saves on its own.
  await setTheme(page, 'light');
  await openRoom(page, LABELS.roomSettings);
  await openDrawer(page, 'tunnel');
  await shot('06-settings-light.png');
  await setTheme(page, 'dark');
  await shot('07-settings-dark.png');

  // 08: diagnostics keeps the facts, history and log tail out of the way.
  await setTheme(page, 'light');
  await openDiagnostics(page);
  await shot('08-diagnostics-light.png');

  // 12: the sidebar row page at a normal desktop height, for the README hero.
  await page.setViewportSize({ width: 1440, height: 1200 });
  await openRoom(page, LABELS.roomOverview);
  await shot('12-sidebar-page.png');

  // 09-11: the narrow screen is not an afterthought. Open the Settings dialog
  // while the viewport is still wide — on a phone the section list is folded
  // behind a picker — then shrink it around the open dialog.
  await page.setViewportSize({ width: 1440, height: 1200 });
  await openRemoteSection(page);
  await page.waitForTimeout(400);
  await page.setViewportSize({ width: 390, height: 844 });
  await openRoom(page, LABELS.roomOverview);
  await resetScroll(page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(outDir, '09-mobile-overview.png') });
  console.log('captured 09-mobile-overview.png');

  const mobileSurface = await uiScope(page);
  const mobileTicket = mobileSurface.locator('[data-testid="ticket"]').first();
  await mobileTicket.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(outDir, '10-mobile-ticket.png') });
  console.log('captured 10-mobile-ticket.png');

  await openRoom(page, LABELS.roomSettings);
  await openDrawer(page, 'access');
  await mobileSurface.locator('[data-testid="drawer-access"]').first().scrollIntoViewIfNeeded();
  await setTheme(page, 'dark');
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, '11-mobile-settings-dark.png') });
  console.log('captured 11-mobile-settings-dark.png');
} catch (error) {
  await page.screenshot({ path: path.join(outDir, 'debug.png') });
  console.error(await page.locator('body').innerText());
  throw error;
} finally {
  await browser.close();
}

console.log('screenshots written to', outDir);
