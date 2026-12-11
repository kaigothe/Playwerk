import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

test('when the window page crashes, a local report is written and the page comes back', async ({
  app,
  window: page,
  userDataDir,
}) => {
  const root = await repoWith({ 'site.yml': '- hosts: all\n' })
  await openProject(page, root)
  await expect(page.getByTestId('row-site.yml')).toBeVisible()

  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.webContents.forcefullyCrashRenderer()
  })

  // The same window shows the app again (the page was reloaded). Playwright's page object belongs
  // to the dead renderer, so the main process is asked what the window shows now.
  await expect
    .poll(
      () =>
        app.evaluate(({ BrowserWindow }) => {
          const contents = BrowserWindow.getAllWindows()[0]?.webContents
          if (contents === undefined) return 'no window'
          if (contents.isCrashed()) return 'crashed'
          if (contents.isLoading()) return 'loading'
          return contents.executeJavaScript(
            "document.querySelector('[data-testid=\"nav-run\"]') !== null ? 'back' : 'empty page'",
          ) as Promise<string>
        }),
      { timeout: 30_000, message: 'the window shows the app again' },
    )
    .toBe('back')

  // One report, local, readable, without the home folder.
  const dir = join(userDataDir, 'crash-reports')
  const files = await readdir(dir)
  expect(files).toHaveLength(1)
  expect(files[0]).toMatch(/-renderer\.txt$/)
  const text = await readFile(join(dir, files[0]!), 'utf8')
  expect(text).toContain('Kind: renderer')
  expect(text).toContain('Reason: killed')
  expect(text).toContain('stays on this computer')
})
