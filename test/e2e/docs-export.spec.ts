import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

const run = promisify(execFile)
const projectRoot = resolve(import.meta.dirname, '../..')

const FILES = {
  'roles/web/defaults/main.yml': '#| The port the web server listens on.\nweb_port: 80\n',
  'roles/web/meta/argument_specs.yml':
    'argument_specs:\n  main:\n    short_description: Installs the web server.\n    options:\n      web_port:\n        type: int\n        default: 80\n        description: The port.\n',
  'roles/web/tasks/main.yml': '- name: Install\n  ansible.builtin.ping:\n',
  'roles/web/README.md': '# The web role\n\nWritten by hand, stays.\n',
  'site.yml': '- name: Web\n  hosts: webserver\n  roles:\n    - web\n',
  'inventory/hosts.yml': 'all:\n  children:\n    webserver:\n      hosts:\n        web1:\n',
}

test('docs export: README of the roles and an HTML overview, from the window', async ({
  window: page,
  app,
}) => {
  test.setTimeout(120_000)
  const root = await repoWith(FILES)
  await openProject(page, root)
  await page.getByTestId('nav-variables').click()
  await page.getByTestId('variables-tab-library').click()
  await page.getByTestId('library-export').click()
  await page.getByTestId('export-run').click()
  await expect(page.getByTestId('export-result')).toContainText('roles/web/README.md', {
    timeout: 30_000,
  })
  await expect(page.getByTestId('export-result')).toContainText('docs/html/index.html')

  const readme = await readFile(join(root, 'roles/web/README.md'), 'utf8')
  expect(readme.startsWith('# The web role\n\nWritten by hand, stays.')).toBe(true)
  expect(readme).toContain('| `web_port` | int | `80` |')

  // The HTML overview opens without a network and without errors: in a window of its own, with
  // every request that is not a file refused (and noted).
  const file = join(root, 'docs/html/roles.html')
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, path) => {
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
    const outside: string[] = []
    ;(globalThis as { __outside?: string[] }).__outside = outside
    win.webContents.session.webRequest.onBeforeRequest((details, callback) => {
      if (details.url.startsWith('file://')) return callback({})
      outside.push(details.url)
      callback({ cancel: true })
    })
    void win.loadFile(path)
  }, file)
  const view = await opened
  const errors: string[] = []
  view.on('pageerror', (error) => errors.push(String(error)))
  view.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  await view.waitForLoadState('load')
  await expect(view.locator('#role-web')).toContainText('Installs the web server.')
  // (The app refuses links out of its own pages; the other page is opened by its address.)
  await view.goto(`file://${join(root, 'docs/html/variables.html')}`)
  await expect(view.locator('table')).toContainText('web_port')
  expect(
    await app.evaluate(() => (globalThis as { __outside?: string[] }).__outside ?? []),
  ).toEqual([])
  expect(errors).toEqual([])
  await view.close()

  // A second export finds nothing to change.
  await page.getByTestId('export-run').click()
  await expect(page.getByTestId('export-result')).toContainText('schon auf dem Stand')
})

test('playwerk docs on the command line: --check finds a difference, the export closes it', async ({
  app,
}) => {
  const root = await repoWith(FILES)
  const execPath = await app.evaluate(() => process.execPath)
  const cli = (...args: string[]) =>
    run(execPath, [join(projectRoot, 'out/main/cli.js'), 'docs', ...args], {
      cwd: root,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    }).then(
      (done) => ({ code: 0, out: done.stdout }),
      (error: { code: number; stdout: string }) => ({ code: error.code, out: error.stdout }),
    )

  const before = await cli('--check')
  expect(before.code).toBe(1)
  expect(before.out).toContain('would change: roles/web/README.md')
  const written = await cli()
  expect(written.code).toBe(0)
  expect(written.out).toContain('written: docs/html/index.html')
  expect(await cli('--check')).toEqual({ code: 0, out: 'Documentation is up to date.\n' })
})
