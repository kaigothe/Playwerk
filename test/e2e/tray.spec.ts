import { expect, test } from './fixtures'
import {
  MEMORY_WARN_MB,
  TRAY_MEMORY_GOAL_MB,
  TRAY_MEMORY_NOISE_MB,
  measureAppMemory,
} from './memory'

/*
 * Background mode: closing the window leaves the app running without a renderer, and the window
 * can be opened again. On a system without a tray (some Linux setups) the app ends with its
 * window instead, which these tests accept.
 */

test('closing the window leaves the app running in the tray without a renderer process', async ({
  app,
  window,
}) => {
  await window.getByTestId('nav-settings').click()
  await expect(window.getByTestId('settings-tray')).toBeChecked()

  let exited = false
  app.process().once('exit', () => (exited = true))
  await app
    .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.close()))
    .catch(() => undefined)
  await expect
    .poll(
      async () =>
        exited ||
        (await app
          .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
          .catch(() => 0)) === 0,
    )
    .toBe(true)
  // No tray on this system (some Linux desktops): the app ends with its window, as it should then.
  test.skip(exited, 'this system has no tray')

  // Still alive: the main process answers, and no process draws a page any more.
  const processes = await app.evaluate(({ app: electronApp }) =>
    electronApp.getAppMetrics().map((metric) => metric.type),
  )
  expect(processes).toContain('Browser')
  expect(processes).not.toContain('Tab')

  // Memory without a window. The goal is 350 MB (macOS measured 349 MB, Linux CI about 420 MB because the
  // working set counts shared pages once per process there). macOS is held to the goal plus a margin for
  // noise, every system to the general warning threshold.
  const memory = await measureAppMemory(app)
  test.info().annotations.push({ type: 'tray-memory-mb', description: String(memory.totalMb) })
  console.log('tray memory MB', memory.totalMb, JSON.stringify(memory.processes))
  expect(memory.totalMb).toBeLessThan(MEMORY_WARN_MB)
  if (process.platform === 'darwin')
    expect(memory.totalMb).toBeLessThan(TRAY_MEMORY_GOAL_MB + TRAY_MEMORY_NOISE_MB)

  // The window comes back (what a click on the tray icon does).
  await app.evaluate(({ app: electronApp }) => electronApp.emit('activate'))
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length))
    .toBe(1)
})

test('without run-in-tray the app ends with its last window', async ({ app, window }) => {
  test.skip(process.platform === 'darwin', 'macOS keeps the app alive without a window anyway')
  await window.getByTestId('nav-settings').click()
  await window.getByTestId('settings-tray').uncheck()
  await expect(window.getByTestId('settings-tray')).not.toBeChecked()
  const closed = new Promise<void>((resolve) => app.process().once('exit', () => resolve()))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.close()))
  await closed
})
