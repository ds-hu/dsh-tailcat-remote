/**
 * Shared Playwright steps for the CI pages that open the remote-access panel.
 *
 * Both the README screenshot run and the desktop-profile browser check start
 * from a fresh profile: onboarding modals block the sidebar, and a first render
 * can precede the plugin's client entry. These helpers own that choreography
 * so the two checks assert different things without drifting apart. The panel
 * lives in the Settings dialog, so every path here opens Settings first.
 */

/** Labels the panel renders in the zh-CN UI. */
export const LABELS = {
  newSession: '新会话',
  settings: '设置',
  accountMenu: '账号菜单',
  nav: '远程访问',
  roomOverview: '总览',
  roomSettings: '设置',
  roomDiagnostics: '诊断',
  ticket: '配对票根',
  showAddress: '显示地址',
  hideAddress: '隐藏地址',
  showQr: '显示二维码',
  hideQr: '隐藏二维码',
  installMissing: '没有找到 tailcat',
};

/** Dismiss the onboarding modals (preview notice, API-key step) that block the sidebar. */
export async function dismissModals(page) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const dismiss = page
      .locator('button:visible, [role="button"]:visible')
      .filter({ hasText: /^(继续|稍后配置|关闭)$/ })
      .first();
    if ((await dismiss.count()) > 0) {
      await dismiss.click({ force: true }).catch(() => {});
      await page.waitForTimeout(500);
      continue;
    }
    const skip = page.getByText('稍后配置', { exact: true }).first();
    if ((await skip.count()) > 0 && (await skip.isVisible().catch(() => false))) {
      await skip.click({ force: true }).catch(() => {});
      await page.waitForTimeout(500);
      continue;
    }
    const addKey = page.getByText('添加 API Key', { exact: true }).first();
    if ((await addKey.count()) > 0 && (await addKey.isVisible().catch(() => false))) {
      // The sign-in step has no skip button; opening the credential editor
      // exposes its cancel action, which is the supported way past it.
      await addKey.click({ force: true }).catch(() => {});
      await page.waitForTimeout(500);
      continue;
    }
    await page.waitForTimeout(400);
  }
}

/** Click the first visible match, waiting for it to appear; returns whether it clicked. */
async function clickVisible(locator, timeout = 5_000) {
  const first = locator.first();
  try {
    await first.waitFor({ state: 'visible', timeout });
  } catch {
    return false;
  }
  await first.click().catch(() => {});
  return true;
}

/**
 * The Settings dialog root. The dialog is a modal with `role="dialog"`, and its
 * section list is the only place the remote-access entry means "the section":
 * the sidebar can carry a shortcut row with the same name, so every query here
 * is scoped to the dialog instead of the page.
 * @param page - Playwright page.
 */
export function settingsDialog(page) {
  return page.locator('[data-shortcut-modal="settings"]');
}

/** The remote-access entry inside the Settings navigation. */
export function settingsSection(page) {
  return settingsDialog(page).getByRole('button', { name: LABELS.nav, exact: true }).first();
}

/**
 * Open the Settings dialog and wait for the remote-access section to be listed.
 *
 * There are three ways in, and which one exists depends on the composition:
 *
 * - the shell's plain Settings button, when nothing owns the sidebar's bottom
 *   seat;
 * - the account launcher's menu, which is the usual case and the only one that
 *   works on a Linux web build — the `settings.open` command is bound on macOS
 *   and Windows only, so the shortcut is the last resort;
 * - the shortcut itself.
 *
 * The launcher's trigger takes its accessible name from the account dictionary
 * (`account.menu`) while its visible label reads 更多 when signed out, so the
 * menu item is matched by role first and by text second.
 */
export async function openSettings(page) {
  if ((await settingsDialog(page).count()) === 0) {
    await clickVisible(page.getByRole('button', { name: LABELS.settings, exact: true }));
    await page.waitForTimeout(400);
  }

  if ((await settingsDialog(page).count()) === 0) {
    const launcher = page.getByRole('button', { name: LABELS.accountMenu, exact: true });
    if (await clickVisible(launcher)) {
      await page.waitForTimeout(300);
      const item = page.getByRole('menuitem', { name: LABELS.settings });
      if (!(await clickVisible(item))) {
        await clickVisible(page.getByText(LABELS.settings, { exact: true }));
      }
      await page.waitForTimeout(400);
    }
  }

  if ((await settingsDialog(page).count()) === 0) {
    await page.keyboard.press('Control+Alt+,');
    await page.waitForTimeout(400);
  }

  await settingsSection(page).waitFor({ timeout: 60_000 });
}

/**
 * Open Settings and select the remote-access section, without assuming what it
 * shows: the install-card run lands on the same section with no pairing card.
 */
export async function openRemoteSection(page) {
  await openSettings(page);
  await settingsSection(page).click();
}

/**
 * Open the remote-access section and wait for the pairing ticket.
 * @returns whether the ticket appeared.
 */
export async function openRemotePage(page) {
  await openRemoteSection(page);
  try {
    await settingsDialog(page).locator('[data-testid="ticket"]').first().waitFor({ timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * The surface currently showing the console: the Settings dialog when it is on
 * top, otherwise the main-area page opened from the sidebar row.
 */
export async function uiScope(page) {
  const dialog = settingsDialog(page);
  if (await dialog.isVisible().catch(() => false)) return dialog;
  const pageSurface = page.locator('.tcr-page');
  if ((await pageSurface.count()) > 0) return pageSurface.first();
  return dialog;
}

/** Select one of the three rooms on whichever surface is showing. */
export async function openRoom(page, label) {
  const scope = await uiScope(page);
  const tab = scope.getByRole('tab', { name: label, exact: true }).first();
  await tab.waitFor({ timeout: 10_000 });
  await tab.click();
  await page.waitForTimeout(350);
}

/** Expand one settings drawer by id (`tunnel`, `relay`, `address`, `access`, `automation`). */
export async function openDrawer(page, id) {
  const scope = await uiScope(page);
  const drawer = scope.locator(`[data-testid="drawer-${id}"]`).first();
  await drawer.waitFor({ timeout: 10_000 });
  if ((await drawer.getAttribute('data-open')) !== 'true') {
    await drawer.locator('.tcr-drawer-head').click();
    await page.waitForTimeout(400);
  }
}

/** Switch the shell between the two supported themes without touching prefs. */
export async function setTheme(page, theme) {
  await page.evaluate((value) => {
    if (value === 'dark') document.body.setAttribute('data-ds-dark-theme', '');
    else document.body.removeAttribute('data-ds-dark-theme');
  }, theme);
  await page.waitForTimeout(300);
}

/** Wait for the app shell to render, whatever modal is on top of it. */
export async function waitForShell(page) {
  await page.getByText(LABELS.newSession, { exact: true }).first().waitFor({ timeout: 60_000 });
}

/**
 * Open the remote-access section from a freshly loaded page, retrying once after
 * a reload because a fresh profile can render the shell before the plugin's
 * section is visible to the settings navigation.
 * @param page - Playwright page already navigated to the Harness.
 */
export async function enterRemotePage(page) {
  await waitForShell(page);
  await dismissModals(page);
  let opened = await openRemotePage(page);
  if (!opened) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2_000);
    await dismissModals(page);
    opened = await openRemotePage(page);
  }
  if (!opened) {
    const current = await page
      .locator('[aria-current="true"]')
      .evaluateAll((nodes) => nodes.map((node) => node.textContent));
    throw new Error(`the remote-access section did not open; current sections: ${JSON.stringify(current)}`);
  }
}

/**
 * Leave Settings and open the same page through its optional sidebar row.
 *
 * This is the path the `sidebarEntry` switch adds: a main-area panel keyed by
 * the section id. The dialog must be gone first, or the row sits behind a modal
 * and both entries share an accessible name.
 * @param page - Playwright page already showing the remote-access section.
 */
export async function openSidebarPage(page) {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  if ((await page.locator('.tcr-page').count()) === 0) {
    const row = page.getByRole('button', { name: LABELS.nav, exact: true }).first();
    await row.waitFor({ state: 'visible', timeout: 30_000 });
    await row.click();
  }
  await page.locator('.tcr-page').first().waitFor({ timeout: 30_000 });
  await page.locator('.tcr-page .tcr-section').first().waitFor({ timeout: 30_000 });
}

/** Put the console (dialog or main-area page) back at the top. */
export async function resetScroll(page) {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    for (const root of document.querySelectorAll('[data-shortcut-modal="settings"], .tcr-page')) {
      for (const element of [root, ...root.querySelectorAll('*')]) {
        if (element.scrollTop) element.scrollTop = 0;
      }
    }
  });
  await page.waitForTimeout(300);
}

/** Select the diagnostics room and unfold the log tail. */
export async function openDiagnostics(page) {
  await openRoom(page, LABELS.roomDiagnostics);
  const details = (await uiScope(page)).locator('details.tcr-log').first();
  await details.waitFor({ timeout: 10_000 });
  await details.locator('summary').click();
  await details.locator('.tcr-log-body').first().waitFor({ timeout: 10_000 });
}

/** Assert the address starts masked, reveals on demand, and hides again. */
export async function assertMaskedAddress(page) {
  await openRoom(page, LABELS.roomOverview);
  const address = (await uiScope(page)).locator('.tcr-ticket-address').first();
  await address.waitFor({ timeout: 10_000 });
  const masked = (await address.innerText()).trim();
  if (!/^\*{8,}$/.test(masked)) {
    throw new Error(`the pairing address must default to a long mask, got: ${masked}`);
  }
  await page.getByRole('button', { name: LABELS.showAddress, exact: true }).first().click();
  await page.waitForTimeout(300);
  const revealed = (await address.innerText()).trim();
  if (revealed === masked || revealed.length < 8) {
    throw new Error(`the pairing address did not reveal, got: ${revealed}`);
  }
  await page.getByRole('button', { name: LABELS.hideAddress, exact: true }).first().click();
  await page.waitForTimeout(300);
  if (!/^\*{8,}$/.test((await address.innerText()).trim())) {
    throw new Error('the pairing address did not hide again');
  }
}
