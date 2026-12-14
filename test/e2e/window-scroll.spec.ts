import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

/*
 * In a small window only the content of the work area may scroll: the header, the navigation bar
 * and the status bar stay where they are, in every area (M8-04).
 */
const sections = [
  'project',
  'editor',
  'inventory',
  'variables',
  'modules',
  'builder',
  'run',
  'terminal',
  'git',
  'vault',
  'settings',
] as const

for (const height of [600, 500]) {
  test(`the window itself never scrolls, in every area (900 x ${height})`, async ({
    app,
    window: page,
  }) => {
    test.setTimeout(120_000)
    await openProject(
      page,
      await repoWith({
        'inventory/hosts.yml': 'all:\n  hosts:\n    h1:\n',
        'site.yml': '- hosts: all\n  tasks: []\n',
      }),
    )
    // The size of the content area of the window itself, not of the page.
    await app.evaluate(
      ({ BrowserWindow }, size) => {
        const win = BrowserWindow.getAllWindows()[0]!
        win.setMinimumSize(300, 300)
        win.setContentSize(size.width, size.height)
      },
      { width: 900, height },
    )
    await expect.poll(() => page.evaluate(() => window.innerHeight)).toBe(height)

    for (const section of sections) {
      const nav = page.getByTestId(`nav-${section}`)
      if ((await nav.count()) === 0) continue
      await nav.click()
      // The settings are in categories: the one with the visually hidden legend must be open.
      if (section === 'settings') await page.getByTestId('settings-category-monitor').click()
      await page.waitForTimeout(300)
      const before = await nav.boundingBox()
      const scroll = await page.evaluate(() => {
        const root = document.scrollingElement!
        return { total: root.scrollHeight, shown: root.clientHeight }
      })
      expect(scroll.total, `${section}: the document is higher than the window`).toBe(scroll.shown)

      // A turn of the mouse wheel over the work area must not move the navigation bar.
      const main = await page.locator('main').boundingBox()
      await page.mouse.move(main!.x + main!.width / 2, main!.y + main!.height / 2)
      await page.mouse.wheel(0, 2000)
      await page.waitForTimeout(150)
      expect(await nav.boundingBox(), `${section}: navigation moved`).toEqual(before)
    }
  })
}

test('in a small window the last part of the settings can still be reached by scrolling the work area', async ({
  app,
  window: page,
}) => {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]!
    win.setMinimumSize(300, 300)
    win.setContentSize(900, 500)
  })
  await expect.poll(() => page.evaluate(() => window.innerHeight)).toBe(500)
  await page.getByTestId('nav-settings').click()
  await page.getByTestId('settings-category-ansible').click()
  const last = page.getByTestId('setting-environment').locator('[data-testid^="tool-"]').last()
  await last.scrollIntoViewIfNeeded()
  await expect(last).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0)
})
