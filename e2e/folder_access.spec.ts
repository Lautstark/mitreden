import { expect, test, type Page } from '@playwright/test';
import { fakeFolders, readFolders, writeFolders } from './folders.ts';

/*
 * The data folder the browser let go of, said on the page and given back in
 * one press.
 *
 * After a reload Chrome may withdraw the permission on the folder the
 * sentences live in. The page then shows the browser's copy, which can be
 * older than the folder, and until now the only sentence about it was in
 * Einstellungen → „Deine Daten". These run that reload against
 * e2e/folders.ts's stand-in folder, with the page's own code — sicherung's
 * Ablage — doing the restoring and the asking.
 */

const notice = (page: Page) => page.locator('#folderAccess');
const names = (page: Page) => page.locator('#rows .collections__name');
const allow = /^(Zugriff erlauben|Allow access)$/;

async function start(page: Page): Promise<void> {
  await fakeFolders(page);
  await page.goto('/?lang=de');
  await expect(page.locator('#rows .collections__item')).toHaveCount(1);
}

/** Makes „Lautstark" the store through „Deine Daten", as a person would. */
async function chooseDataFolder(page: Page): Promise<void> {
  await writeFolders(page, { permission: { Lautstark: 'granted' } });
  await page.evaluate(() => {
    (window as unknown as { showDirectoryPicker: () => Promise<File> })
      .showDirectoryPicker = async () => new File([], 'Lautstark');
  });
  await page.click('#gear');
  await page.click('#p-data > summary');
  await expect(page.locator('#p-data')).toHaveJSProperty('open', true);
  await page.locator('#wherebox').getByRole('button', { name: /^(Ordner wählen …|Choose a folder …)$/ }).click();
  await page.locator('#wherebox').getByRole('button', { name: /^(„Lautstark“ direkt benutzen|Use “Lautstark” directly)$/ }).click();
  await expect(page.locator('#wherebox .where')).toContainText('Lautstark');
  await page.keyboard.press('Escape');
  await expect(page.locator('#setup')).not.toBeVisible();
  // The Sammlung is in the folder now - once the adoption's writes have landed,
  // which is after the panel has already named the folder.
  await expect.poll(async () => Object.keys((await readFolders(page)).files)
    .some((path) => path.startsWith('Lautstark/mitreden/sammlungen/'))).toBe(true);
}

/** Another device renamed the Sammlung in the folder while this browser was
 *  away: the folder is newer than the copy this browser holds. */
async function renameInFolder(page: Page, name: string): Promise<void> {
  const state = await readFolders(page);
  const file = Object.keys(state.files).find((path) => path.startsWith('Lautstark/mitreden/sammlungen/'))!;
  const record = JSON.parse(state.files[file]!);
  await writeFolders(page, {
    files: { ...state.files, [file]: JSON.stringify({ ...record, name, updatedAt: record.updatedAt + 1000 }) },
  });
}

test('after a reload with the folder withdrawn, one press asks for it and shows the folder\'s newer state', async ({ page }) => {
  await page.clock.install();
  await start(page);
  await chooseDataFolder(page);
  const before = (await names(page).first().textContent())!.trim();

  await renameInFolder(page, 'Aus dem Ordner');
  // And the browser, between visits, withdrew access.
  await writeFolders(page, { permission: { Lautstark: 'prompt' }, asked: [] });
  await page.reload();
  await expect(page.locator('#rows .collections__item')).toHaveCount(1);

  await expect(notice(page)).toBeVisible();
  await expect(notice(page)).toContainText(/Der Ordner „Lautstark“ ist gemerkt|The folder “Lautstark” is remembered/);
  await expect(notice(page)).toContainText(/Bei jedem Besuch zulassen|Allow on every visit/);
  // At the top of the work column, above the composer.
  await expect(page.locator('main > :first-child')).toHaveId('folderAccess');
  // What is on screen is the browser's older copy.
  await expect(names(page).first()).toHaveText(before);

  await page.evaluate(() => { (window as unknown as { stayed: boolean }).stayed = true; });
  await notice(page).getByRole('button', { name: allow }).click();

  await expect(notice(page)).toHaveCount(0);
  await expect(names(page).first()).toHaveText('Aus dem Ordner');
  expect((await readFolders(page)).asked).toEqual(['Lautstark']);
  // Pulled and redrawn, not reloaded.
  expect(await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed)).toBe(true);

  /* The watch boot leaves off for a folder that could not answer is armed by
     the press: the next edit from elsewhere arrives without a reload. */
  await renameInFolder(page, 'Wieder aus dem Ordner');
  await page.clock.runFor(31_000);
  await expect(names(page).first()).toHaveText('Wieder aus dem Ordner');
});

test('the notice follows the page into English without a reload', async ({ page }) => {
  await start(page);
  await chooseDataFolder(page);
  await writeFolders(page, { permission: { Lautstark: 'prompt' }, asked: [] });
  await page.reload();
  await expect(notice(page)).toContainText('Bei jedem Besuch zulassen');

  await page.evaluate(() => { (window as unknown as { stayed: boolean }).stayed = true; });
  await page.click('#gear');
  await page.locator('#lang').getByText('English').click();
  await page.keyboard.press('Escape');
  await expect(notice(page)).toContainText('The folder “Lautstark” is remembered');
  await expect(notice(page)).toContainText('Allow on every visit');
  await expect(notice(page).getByRole('button')).toHaveText('Allow access');
  expect(await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed)).toBe(true);
});

test('nothing is said while the folder works, or where there is none', async ({ page }) => {
  await start(page);
  await expect(page.locator('#rows .collections__item')).toHaveCount(1);
  await expect(notice(page)).toHaveCount(0);

  await chooseDataFolder(page);
  await page.reload();
  await expect(page.locator('#rows .collections__item')).toHaveCount(1);
  await expect(notice(page)).toHaveCount(0);
  expect((await readFolders(page)).asked).toEqual([]);
});
