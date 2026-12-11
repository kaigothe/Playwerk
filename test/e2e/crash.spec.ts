import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, outputOf, test } from './fixtures'
import { repoWith } from './git'

/** The window's state as the main process sees it; never waits longer than a few seconds. */
async function windowState(app: Parameters<typeof outputOf>[0]): Promise<string> {
  const ask = app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]?.webContents
    if (contents === undefined) return 'no window'
    if (contents.isCrashed()) return 'crashed'
    if (contents.isLoading()) return 'loading'
    return contents.executeJavaScript(
      "document.querySelector('[data-testid=\"nav-run\"]') !== null ? 'back' : 'empty page'",
    ) as Promise<string>
  })
  return Promise.race([
    ask,
    new Promise<string>((resolve) => setTimeout(() => resolve('no answer'), 3000)),
  ]).catch((error: unknown) => `error: ${String(error)}`)
}

async function crashAndCheck(
  app: Parameters<typeof outputOf>[0],
  userDataDir: string,
  crash: () => Promise<void>,
): Promise<void> {
  await crash()

  // One report, local, readable, without the home folder.
  const dir = join(userDataDir, 'crash-reports')
  await expect
    .poll(() => readdir(dir).catch(() => []), { timeout: 20_000, message: outputOf(app) })
    .toHaveLength(1)
  const files = await readdir(dir)
  expect(files[0]).toMatch(/-renderer\.txt$/)
  const text = await readFile(join(dir, files[0]!), 'utf8')
  expect(text).toContain('Kind: renderer')
  expect(text).toContain('stays on this computer')

  // The same window shows the app again (the page was reloaded). Playwright's page object belongs
  // to the dead renderer, so the main process is asked what the window shows now.
  let state = ''
  await expect
    .poll(async () => (state = await windowState(app)), { timeout: 30_000 })
    .toBe('back')
    .catch((error: unknown) => {
      throw new Error(`window state "${state}"; app output:\n${outputOf(app)}\n${String(error)}`)
    })
}

test('when the window page dies, a local report is written and the page is shown again', async ({
  app,
  window: page,
  userDataDir,
}) => {
  const root = await repoWith({ 'site.yml': '- hosts: all\n' })
  await openProject(page, root)
  await expect(page.getByTestId('row-site.yml')).toBeVisible()
  // The event Electron sends when the page's process is gone, played on every system: the handling
  // is ours, the dying is Chromium's.
  await crashAndCheck(app, userDataDir, () =>
    app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.webContents.emit(
        'render-process-gone',
        {},
        { reason: 'crashed', exitCode: 133 },
      )
    }),
  )
})

// On Linux in the CI, Chromium itself hangs after a forced crash ("Crashing because hung") before
// the app can answer, so the real thing is only checked where it was seen to work (macOS).
test('a really crashed page is replaced by a new one', async ({
  app,
  window: page,
  userDataDir,
}) => {
  test.skip(process.platform !== 'darwin', 'a forced renderer crash hangs Chromium on Linux CI')
  const root = await repoWith({ 'site.yml': '- hosts: all\n' })
  await openProject(page, root)
  await expect(page.getByTestId('row-site.yml')).toBeVisible()
  await crashAndCheck(app, userDataDir, () =>
    app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.webContents.forcefullyCrashRenderer()
    }),
  )
})
