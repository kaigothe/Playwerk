import { expect, test } from './fixtures'

test('app starts and shows the main window', async ({ app, window }) => {
  await expect(window).toHaveTitle('Playwerk')
  await expect(window.getByRole('img', { name: 'Playwerk' })).toBeVisible()
  await expect(window.getByText('Was bei jedem Server ankommt – und woher es kommt.')).toBeVisible()

  // The DOM renders before the window is shown ('ready-to-show'), which can lag on Linux CI.
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible())),
    )
    .toEqual([true])
})

test('app uses the isolated userData folder', async ({ app, userDataDir }) => {
  const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
  expect(userData).toBe(userDataDir)
})
