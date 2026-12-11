import { expect, test } from './fixtures'

/*
 * Security rules from docs/DECISIONS.md, checked against the real app:
 * isolated renderer, no foreign navigation or windows, validated IPC, strict CSP.
 */

test('renderer has no access to Node.js or Electron internals', async ({ window: page }) => {
  const globals = await page.evaluate(() => ({
    require: typeof (window as unknown as { require?: unknown }).require,
    process: typeof (window as unknown as { process?: unknown }).process,
    module: typeof (window as unknown as { module?: unknown }).module,
    playwerkAreas: Object.keys(window.playwerk).sort(),
  }))

  expect(globals).toEqual({
    require: 'undefined',
    process: 'undefined',
    module: 'undefined',
    playwerkAreas: [
      'ai',
      'app',
      'check',
      'cleanup',
      'diagnostics',
      'docs',
      'drift',
      'environment',
      'files',
      'git',
      'history',
      'inventory',
      'learn',
      'library',
      'live',
      'lsp',
      'model',
      'modules',
      'monitor',
      'project',
      'recordings',
      'roles',
      'run',
      'settings',
      'shell',
      'snippets',
      'system',
      'template',
      'terminal',
      'vault',
      'workspace',
    ],
  })
})

test('all windows run sandboxed and isolated', async ({ app, window: page }) => {
  await expect(page.getByTestId('about-line')).toContainText('Version')
  const prefs = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((w) => {
      // Undocumented in electron.d.ts, but the only way to read the effective preferences.
      const p = (
        w.webContents as unknown as {
          getLastWebPreferences: () => Record<string, unknown> | null
        }
      ).getLastWebPreferences()
      return {
        contextIsolation: p?.contextIsolation,
        nodeIntegration: p?.nodeIntegration,
        sandbox: p?.sandbox,
        webSecurity: p?.webSecurity,
      }
    }),
  )
  expect(prefs).toEqual([
    { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true },
  ])
})

test('navigation to a foreign page is blocked', async ({ window: page }) => {
  const appUrl = page.url()
  await page.evaluate(() => {
    window.location.href = 'https://example.com/'
  })
  await page.waitForTimeout(500)
  expect(page.url()).toBe(appUrl)
})

test('window.open does not create a window', async ({ app, window: page }) => {
  const opened = await page.evaluate(() => window.open('file:///etc/passwd') === null)
  expect(opened).toBe(true)
  const count = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
  expect(count).toBe(1)
})

test('IPC returns typed results and rejects invalid input', async ({ window: page }) => {
  const results = await page.evaluate(async () => ({
    info: await window.playwerk.app.getInfo(),
    badUrl: await window.playwerk.shell.openExternal({ url: 'file:///etc/passwd' }),
    // Bypasses the TypeScript types on purpose: the main process must still reject it.
    badType: await (window.playwerk.shell.openExternal as (input: unknown) => Promise<unknown>)(42),
  }))

  expect(results.info).toMatchObject({ ok: true, value: { versions: { electron: /\d+/ } } })
  expect(results.badUrl).toMatchObject({ ok: false, error: { code: 'invalid-input' } })
  expect(results.badType).toMatchObject({ ok: false, error: { code: 'invalid-input' } })
})

test('streams deliver events and end', async ({ window: page }) => {
  const outcome = await page.evaluate(
    () =>
      new Promise<{ ticks: number[]; ended: boolean }>((resolve) => {
        const ticks: number[] = []
        window.playwerk.diagnostics.ticker(
          { count: 3, intervalMs: 10 },
          {
            onData: (event) => ticks.push(event.tick),
            onEnd: () => resolve({ ticks, ended: true }),
          },
        )
      }),
  )
  expect(outcome).toEqual({ ticks: [1, 2, 3], ended: true })
})

test('streams can be cancelled by the renderer', async ({ window: page }) => {
  const ticks = await page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const ticks: number[] = []
        let ended = false
        const cancel = window.playwerk.diagnostics.ticker(
          { count: 100, intervalMs: 20 },
          {
            onData: (event) => {
              ticks.push(event.tick)
              if (event.tick === 2) cancel()
            },
            onEnd: () => {
              ended = true
            },
          },
        )
        setTimeout(() => resolve(ended ? [-1] : ticks), 500)
      }),
  )
  expect(ticks).toEqual([1, 2])
})

test('invalid stream input is reported through onError', async ({ window: page }) => {
  const error = await page.evaluate(
    () =>
      new Promise<unknown>((resolve) => {
        window.playwerk.diagnostics.ticker(
          { count: 0, intervalMs: 10 },
          { onData: () => undefined, onError: resolve },
        )
      }),
  )
  expect(error).toMatchObject({ code: 'invalid-input' })
})

test('the page has a strict CSP and causes no violations', async ({ window: page }) => {
  const violations: string[] = []
  page.on('console', (message) => {
    if (/Content.Security.Policy/i.test(message.text())) violations.push(message.text())
  })

  await page.reload()
  await expect(page.getByTestId('about-line')).toContainText('Version')

  const csp = await page
    .locator('meta[http-equiv="Content-Security-Policy"]')
    .getAttribute('content')
  expect(csp).toContain("default-src 'none'")
  expect(csp).toContain("script-src 'self'")
  expect(csp).not.toContain('unsafe-eval')
  expect(violations).toEqual([])
})
