// Steps shared by the app checks: how a person moves around the interface.

/** Opens a tab of the session or folder on screen. */
export const tab = (page, name) =>
  page
    .getByRole("navigation", { name: "Views" })
    .getByRole("button", { name: new RegExp(`^${name}(,|$)`) })
    .click();

/** On a phone the inbox and the page take turns. */
export async function showInbox(page) {
  const back = page.locator(".back-button");
  if (await back.isVisible()) await back.click();
}

/** Opens a folder's page: the named one, or that of the session on screen. */
export async function openFolder(page, name) {
  await showInbox(page);
  const rows = page.locator(".folder-row");
  await (name ? rows.filter({ hasText: name }) : rows).first().click();
}
export async function folderTab(page, tabName, folder) {
  const views = page.getByRole("navigation", { name: "Views" });
  const start = views.getByRole("button", { name: "Start", exact: true });
  if (folder || !(await start.isVisible())) await openFolder(page, folder);
  await tab(page, tabName);
}

/** Opens a session from the inbox, looking under Ended when it is not open. */
export async function openSession(page, text = "") {
  await showInbox(page);
  const row = page.locator(".session-row").filter({ hasText: text }).first();
  if (!(await row.isVisible())) {
    const ended = page.getByRole("button", { name: /^Ended \d/ });
    if (
      (await ended.isVisible()) &&
      (await ended.getAttribute("aria-expanded")) === "false"
    )
      await ended.click();
  }
  await row.click();
}

/** Chooses from a session's "More actions" menu. */
export async function moreAction(page, name) {
  await page.locator(".session-more summary").click();
  await page
    .locator(".session-more-menu")
    .getByRole("button", { name, exact: true })
    .click();
}
