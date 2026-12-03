import { expect, test } from './fixtures'

test('app starts and shows the main window', async ({ app, window }) => {
  await expect(window).toHaveTitle('Playwerk')
  await expect(window.getByRole('img', { name: 'Playwerk' })).toBeVisible()
  await expect(window.getByText('Was bei jedem Server ankommt – und woher es kommt.')).toBeVisible()

  const visible = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((w) => w.isVisible()),
  )
  expect(visible).toEqual([true])
})

test('app uses the isolated userData folder', async ({ app, userDataDir }) => {
  const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
  expect(userData).toBe(userDataDir)
})
