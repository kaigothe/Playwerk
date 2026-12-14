import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, goToSettings, launchApp, test } from './fixtures'

/*
 * The settings view (M8-02): categories on the left, the settings of one category on the right, a
 * search over all of them. The view is made from the registry, so one test of the real window is
 * enough for the way through it.
 */
test('choose a category, change a setting, search across categories, reset; the value stays after a restart', async () => {
  test.setTimeout(90_000)
  const userData = await mkdtemp(join(tmpdir(), 'playwerk-e2e-settings-'))
  let app = await launchApp(userData)
  try {
    let page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await goToSettings(page)

    // The search has the focus; the first category is open.
    await expect(page.getByTestId('settings-search')).toBeFocused()
    await expect(page.getByTestId('setting-theme')).toBeVisible()
    await expect(page.getByTestId('setting-runHistoryDays')).toHaveCount(0)

    // Another category, a number: changed, marked as changed.
    await page.getByTestId('settings-category-terminal').click()
    await page.getByTestId('settings-history-days').fill('30')
    await expect(page.getByTestId('setting-modified-runHistoryDays')).toBeVisible()

    // The search finds a setting of a category that is not open, and it can be changed right there.
    await page.getByTestId('settings-search').fill('remote abrufen')
    await expect(page.getByTestId('settings-category-git')).toContainText('1')
    await expect(page.getByTestId('settings-category-terminal')).toHaveCount(0)
    // The box follows the saved setting, so it changes after the answer of the main process.
    await page.getByTestId('settings-git-auto-fetch').click()
    await expect(page.getByTestId('settings-git-auto-fetch')).not.toBeChecked()
    await expect(page.getByTestId('setting-modified-gitAutoFetch')).toBeVisible()
    await page.getByTestId('settings-search').fill('qqqq')
    await expect(page.getByTestId('settings-empty')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-search')).toHaveValue('')

    // Reset brings the default back.
    await page.getByTestId('settings-search').fill('remote abrufen')
    await page.getByTestId('setting-reset-gitAutoFetch').click()
    await expect(page.getByTestId('settings-git-auto-fetch')).toBeChecked()
    await expect(page.getByTestId('setting-modified-gitAutoFetch')).toHaveCount(0)
    await app.close()

    // After a restart the changed value is still there, and so is "unchanged" for the other.
    app = await launchApp(userData)
    page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await goToSettings(page, 'terminal')
    await expect(page.getByTestId('settings-history-days')).toHaveValue('30')
    await expect(page.getByTestId('setting-modified-runHistoryDays')).toBeVisible()
    await page.getByTestId('setting-reset-runHistoryDays').click()
    await expect(page.getByTestId('settings-history-days')).toHaveValue('90')
  } finally {
    await app.close().catch(() => undefined)
  }
})
