import { expect, test } from './fixtures'

test('the window frame follows the app theme', async ({ app, window }) => {
  const frame = () =>
    app.evaluate(({ BrowserWindow, nativeTheme }) => ({
      source: nativeTheme.themeSource,
      background: BrowserWindow.getAllWindows()[0]?.getBackgroundColor(),
    }))

  // Dark is the default.
  await expect.poll(frame).toEqual({ source: 'dark', background: '#0F1115' })

  await window.getByRole('button', { name: 'Helles Design verwenden' }).click()
  await expect.poll(frame).toEqual({ source: 'light', background: '#FFFFFF' })

  await window.getByRole('button', { name: 'Dunkles Design verwenden' }).click()
  await expect.poll(frame).toEqual({ source: 'dark', background: '#0F1115' })
})
