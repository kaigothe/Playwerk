import { existsSync } from 'node:fs'
import { join } from 'node:path'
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

test('the built app creates its local database in userData', async ({ app, userDataDir }) => {
  void app
  const file = join(userDataDir, 'playwerk.db')
  const { DatabaseSync } = await import('node:sqlite')
  // The file exists before the migrations have run: wait for the tables, not for the file.
  const tables = () => {
    if (!existsSync(file)) return []
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      return (
        db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
      ).map((t) => t.name)
    } catch {
      return []
    } finally {
      db.close()
    }
  }
  await expect.poll(tables).toEqual(expect.arrayContaining(['measurements', 'runs', 'recordings']))
})
