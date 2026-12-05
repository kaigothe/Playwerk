import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, openProject, test } from './fixtures'
import { git, repoWith, tempDir } from './git'

/** Collects what would show a broken CSP or a crash: page errors, console errors, CSP violations. */
function watchProblems(page: Page): string[] {
  const problems: string[] = []
  const note = (text: string) => {
    problems.push(text)
    console.log(`PROBLEM ${text.slice(0, 300)}`)
  }
  page.on('pageerror', (error) => note(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') note(`console: ${message.text()}`)
  })
  return problems
}

async function projectWith(files: Record<string, string>): Promise<string> {
  return repoWith(files)
}

/** The text of the editor, as Monaco shows it (it renders spaces as non-breaking ones). */
async function editorText(page: Page): Promise<string> {
  return (await page.locator('.monaco-editor .view-lines').innerText()).replaceAll('\u00a0', ' ')
}

test('a file opens in the editor, can be changed and saved, and the file on disk matches', async ({
  window: page,
}) => {
  const problems = watchProblems(page)
  const root = await projectWith({ 'site.yml': '- hosts: all\n  tasks: []\n' })
  await openProject(page, root)

  await page.getByTestId('row-site.yml').click()
  await expect(page.getByTestId('monaco')).toBeVisible()
  await expect(page.locator('.monaco-editor')).toBeVisible()
  await expect(page.getByTestId('editor-language')).toHaveText('YAML')
  await expect(page.getByTestId('tab-site.yml')).toBeVisible()
  expect(await editorText(page)).toContain('hosts: all')

  // Type at the start of the text.
  // This version of Monaco takes input through an EditContext element, not a textarea.
  await page.locator('.monaco-editor .native-edit-context').focus()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.type('# changed in Playwerk\n')
  await expect(page.getByTestId('tab-site.yml').getByTestId('dirty-marker')).toBeVisible()
  // Nothing is written until the user saves.
  expect(await readFile(join(root, 'site.yml'), 'utf8')).toBe('- hosts: all\n  tasks: []\n')

  await page.keyboard.press('ControlOrMeta+s')
  await expect(page.getByTestId('tab-site.yml').getByTestId('dirty-marker')).toHaveCount(0)
  expect(await readFile(join(root, 'site.yml'), 'utf8')).toBe(
    '# changed in Playwerk\n- hosts: all\n  tasks: []\n',
  )
  expect(problems).toEqual([])
})

/** Counts CSP violations reported by the page itself, whatever the console says. */
async function watchViolations(page: Page): Promise<() => Promise<unknown[]>> {
  await page.addInitScript(() => {
    ;(window as unknown as { __violations: unknown[] }).__violations = []
    document.addEventListener('securitypolicyviolation', (event) => {
      ;(window as unknown as { __violations: unknown[] }).__violations.push({
        directive: event.effectiveDirective,
        blocked: event.blockedURI,
        sample: event.sample,
      })
    })
  })
  return () => page.evaluate(() => (window as unknown as { __violations: unknown[] }).__violations)
}

const tabOf = (page: Page, path: string) => page.getByTestId(`tab-${path}`)
const dirtyMarkerOf = (page: Page, path: string) => tabOf(page, path).getByTestId('dirty-marker')

async function typeIntoEditor(page: Page, text: string): Promise<void> {
  await page.locator('.monaco-editor .native-edit-context').focus()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(text)
}

test.describe('tabs', () => {
  test('every file has its own tab, and switching keeps each text', async ({ window: page }) => {
    const root = await projectWith({ 'a.yml': 'alpha: 1\n', 'b.yml': 'beta: 2\n' })
    await openProject(page, root)

    await page.getByTestId('row-a.yml').click()
    await typeIntoEditor(page, '# only in a\n')
    await page.getByTestId('row-b.yml').click()
    await expect(tabOf(page, 'b.yml')).toHaveAttribute('aria-selected', 'true')
    await expect.poll(() => editorText(page)).toContain('beta: 2')
    expect(await editorText(page)).not.toContain('only in a')

    await tabOf(page, 'a.yml').click()
    await expect.poll(() => editorText(page)).toContain('only in a')
    await expect(dirtyMarkerOf(page, 'a.yml')).toBeVisible()
    await expect(dirtyMarkerOf(page, 'b.yml')).toHaveCount(0)
  })

  test('closing a tab with unsaved changes asks; "Nicht speichern" leaves the file as it is', async ({
    window: page,
  }) => {
    const root = await projectWith({ 'a.yml': 'alpha: 1\n' })
    await openProject(page, root)
    await page.getByTestId('row-a.yml').click()
    await typeIntoEditor(page, '# unsaved\n')

    await page.getByTestId('close-a.yml').click()
    const dialog = page.getByTestId('close-dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Abbrechen' }).click()
    await expect(tabOf(page, 'a.yml')).toBeVisible()

    await page.getByTestId('close-a.yml').click()
    await dialog.getByRole('button', { name: 'Nicht speichern' }).click()
    await expect(tabOf(page, 'a.yml')).toHaveCount(0)
    expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('alpha: 1\n')
  })

  test('closing a tab with unsaved changes can save them', async ({ window: page }) => {
    const root = await projectWith({ 'a.yml': 'alpha: 1\n' })
    await openProject(page, root)
    await page.getByTestId('row-a.yml').click()
    await typeIntoEditor(page, '# saved on close\n')

    await page.getByTestId('close-a.yml').click()
    await page
      .getByTestId('close-dialog')
      .getByRole('button', { name: 'Speichern', exact: true })
      .click()
    await expect(tabOf(page, 'a.yml')).toHaveCount(0)
    expect(await readFile(join(root, 'a.yml'), 'utf8')).toContain('# saved on close')
  })

  test('a renamed file keeps its tab, with the new name', async ({ window: page }) => {
    const root = await projectWith({ 'a.yml': 'alpha: 1\n' })
    await openProject(page, root)
    await page.getByTestId('row-a.yml').click()
    await expect(tabOf(page, 'a.yml')).toBeVisible()

    await page.getByRole('button', { name: 'Umbenennen' }).click()
    await page.getByLabel('Name').fill('renamed.yml')
    await page.getByRole('button', { name: 'Umbenennen' }).last().click()
    await expect(tabOf(page, 'renamed.yml')).toBeVisible()
    await expect(tabOf(page, 'a.yml')).toHaveCount(0)
    expect(await editorText(page)).toContain('alpha: 1')
  })
})

test.describe('changes from outside', () => {
  test('a clean file is reloaded by itself', async ({ window: page }) => {
    const root = await projectWith({ 'a.yml': 'version: 1\n' })
    await openProject(page, root)
    await page.getByTestId('row-a.yml').click()
    expect(await editorText(page)).toContain('version: 1')

    await writeFile(join(root, 'a.yml'), 'version: 2\n')
    await expect.poll(() => editorText(page), { timeout: 5000 }).toContain('version: 2')
    await expect(dirtyMarkerOf(page, 'a.yml')).toHaveCount(0)
    await expect(page.getByTestId('external-banner')).toHaveCount(0)
  })

  test('a file with unsaved changes is not overwritten: the user chooses', async ({
    window: page,
  }) => {
    const root = await projectWith({ 'a.yml': 'version: 1\n' })
    await openProject(page, root)
    await page.getByTestId('row-a.yml').click()
    await typeIntoEditor(page, '# mine\n')

    await writeFile(join(root, 'a.yml'), 'version: 2 by someone else\n')
    const banner = page.getByTestId('external-banner')
    await expect(banner).toBeVisible({ timeout: 5000 })
    // My text is still there.
    expect(await editorText(page)).toContain('# mine')

    // Saving is refused as long as the conflict stands ...
    await page.keyboard.press('ControlOrMeta+s')
    await expect(banner).toBeVisible()
    expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('version: 2 by someone else\n')

    // ... and "Meine Version speichern" replaces the other one on purpose.
    await banner.getByRole('button', { name: 'Meine Version speichern' }).click()
    await expect(banner).toHaveCount(0)
    expect(await readFile(join(root, 'a.yml'), 'utf8')).toContain('# mine')
  })

  test('"Neu laden" drops my changes and takes the file as it is', async ({ window: page }) => {
    const root = await projectWith({ 'a.yml': 'version: 1\n' })
    await openProject(page, root)
    await page.getByTestId('row-a.yml').click()
    await typeIntoEditor(page, '# mine\n')
    await writeFile(join(root, 'a.yml'), 'version: 2\n')

    const banner = page.getByTestId('external-banner')
    await expect(banner).toBeVisible({ timeout: 5000 })
    await banner.getByRole('button', { name: /Neu laden/ }).click()
    await expect.poll(() => editorText(page)).toContain('version: 2')
    expect(await editorText(page)).not.toContain('# mine')
    await expect(dirtyMarkerOf(page, 'a.yml')).toHaveCount(0)
  })

  test('a file that is deleted gets a notice, and can be saved again', async ({ window: page }) => {
    const root = await projectWith({ 'a.yml': 'version: 1\n' })
    await openProject(page, root)
    await page.getByTestId('row-a.yml').click()

    await rm(join(root, 'a.yml'))
    const banner = page.getByTestId('external-banner')
    await expect(banner).toContainText('gelöscht oder verschoben', { timeout: 5000 })
    await banner.getByRole('button', { name: 'Erneut speichern' }).click()
    await expect(banner).toHaveCount(0)
    expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('version: 1\n')
  })

  test('saving a file is not mistaken for a change from outside', async ({ window: page }) => {
    const root = await projectWith({ 'a.yml': 'version: 1\n' })
    await openProject(page, root)
    await page.getByTestId('row-a.yml').click()
    await typeIntoEditor(page, '# mine\n')
    await page.keyboard.press('ControlOrMeta+s')
    await expect(dirtyMarkerOf(page, 'a.yml')).toHaveCount(0)

    // Give the file watcher time to report the write.
    await page.waitForTimeout(1200)
    await expect(page.getByTestId('external-banner')).toHaveCount(0)
    await typeIntoEditor(page, '# second\n')
    await page.keyboard.press('ControlOrMeta+s')
    await expect(dirtyMarkerOf(page, 'a.yml')).toHaveCount(0)
    await page.waitForTimeout(1200)
    await expect(page.getByTestId('external-banner')).toHaveCount(0)
  })
})

test.describe('files that are not text', () => {
  test('a vault file is not shown as text', async ({ window: page }) => {
    const root = await projectWith({
      'secrets.yml': '$ANSIBLE_VAULT;1.1;AES256\n6162636465666768\n',
    })
    await openProject(page, root)
    await page.getByTestId('row-secrets.yml').click()
    await expect(page.getByTestId('notice-vault')).toContainText('mit Ansible Vault verschlüsselt')
    await expect(page.locator('.monaco-editor')).toHaveCount(0)
    // The ciphertext is not in the page at all.
    await expect(page.locator('body')).not.toContainText('6162636465666768')
  })

  test('a binary file is not opened', async ({ window: page }) => {
    const root = await projectWith({ 'a.yml': 'a: 1\n' })
    await writeFile(join(root, 'image.bin'), Buffer.from([0, 1, 2, 3, 0, 255]))
    await openProject(page, root)
    await page.getByTestId('row-image.bin').click()
    await expect(page.getByTestId('notice-binary')).toBeVisible()
  })
})

test.describe('languages and look', () => {
  test('the language follows the file name', async ({ window: page }) => {
    const root = await projectWith({
      'site.yml': 'a: 1\n',
      'motd.j2': 'Welcome {{ name }}\n',
      'ansible.cfg': '[defaults]\nforks = 5\n',
      'README.md': '# Title\n',
      'notes.txt': 'plain\n',
    })
    await openProject(page, root)
    const expected: [string, string][] = [
      ['site.yml', 'YAML'],
      ['motd.j2', 'Jinja2'],
      ['ansible.cfg', 'INI'],
      ['README.md', 'Markdown'],
      ['notes.txt', 'Text'],
    ]
    for (const [file, label] of expected) {
      await page.getByTestId(`row-${file}`).click()
      await expect(page.getByTestId('editor-language')).toHaveText(label)
    }
  })

  test('YAML and Jinja2 are highlighted', async ({ window: page }) => {
    const root = await projectWith({
      'site.yml': 'name: web\ncount: 3\n',
      'motd.j2': 'Hello {{ name | upper }} {% if x %}y{% endif %}\n',
    })
    await openProject(page, root)

    const classesIn = (selector: string) =>
      page
        .locator(`.monaco-editor .view-line ${selector}`)
        .evaluateAll((spans) => [
          ...new Set(
            spans.flatMap((span) => [...span.classList].filter((name) => /^mtk\d+$/.test(name))),
          ),
        ])

    await page.getByTestId('row-site.yml').click()
    await expect(page.locator('.monaco-editor .view-line span span').first()).toBeVisible()
    // Keys, values and numbers get different token classes: more than the single plain one.
    await expect.poll(async () => (await classesIn('span span')).length).toBeGreaterThan(1)

    await page.getByTestId('row-motd.j2').click()
    await expect(page.getByTestId('editor-language')).toHaveText('Jinja2')
    await expect.poll(async () => (await classesIn('span span')).length).toBeGreaterThan(2)
  })

  test('the editor follows the light and dark theme of the app', async ({ window: page }) => {
    const root = await projectWith({ 'a.yml': 'a: 1\n' })
    await openProject(page, root)
    await page.getByTestId('row-a.yml').click()
    await expect(page.locator('.monaco-editor.vs-dark')).toBeVisible()

    await page.getByRole('button', { name: 'Helles Design verwenden' }).click()
    await expect(page.locator('.monaco-editor.vs-dark')).toHaveCount(0)
    await expect(page.locator('.monaco-editor.vs')).toBeVisible()

    await page.getByRole('button', { name: 'Dunkles Design verwenden' }).click()
    await expect(page.locator('.monaco-editor.vs-dark')).toBeVisible()
  })

  test('the cursor position is shown', async ({ window: page }) => {
    const root = await projectWith({ 'a.yml': 'one\ntwo\nthree\n' })
    await openProject(page, root)
    await page.getByTestId('row-a.yml').click()
    await page.locator('.monaco-editor .native-edit-context').focus()
    await page.keyboard.press('ControlOrMeta+Home')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('End')
    await expect(page.getByTestId('editor-position')).toHaveText('3:6')
  })
})

test.describe('security and offline', () => {
  test("Monaco's widgets cause no CSP violations: find, context menu, suggestions, hover", async ({
    window: page,
  }) => {
    const violations = await watchViolations(page)
    const problems = watchProblems(page)
    const root = await projectWith({ 'site.yml': '- hosts: all\n  tasks:\n    - debug: msg=hi\n' })
    await openProject(page, root)
    await page.getByTestId('row-site.yml').click()
    await expect(page.locator('.monaco-editor')).toBeVisible()

    await page.locator('.monaco-editor .native-edit-context').focus()
    await page.keyboard.press('ControlOrMeta+f')
    await expect(page.locator('.monaco-editor .find-widget.visible')).toBeVisible()
    await page.keyboard.type('hosts')
    await page.keyboard.press('Escape')

    await page
      .locator('.monaco-editor .view-lines')
      .click({ button: 'right', position: { x: 80, y: 10 } })
    await expect(page.locator('.monaco-menu, .context-view').first()).toBeVisible()
    await page.keyboard.press('Escape')

    await page.keyboard.press('ControlOrMeta+Space')
    await page.keyboard.press('Escape')
    await page.locator('.monaco-editor .view-lines span').first().hover()
    await page.waitForTimeout(800)

    expect(await violations()).toEqual([])
    expect(problems).toEqual([])
  })

  test('the editor works without a network, and asks for nothing outside the app', async ({
    app,
    window: page,
  }) => {
    const outside: string[] = []
    page.on('request', (request) => {
      if (!request.url().startsWith('file://')) outside.push(request.url())
    })
    await app.context().setOffline(true)

    const root = await projectWith({ 'a.yml': 'offline: true\n' })
    await openProject(page, root)
    await page.getByTestId('row-a.yml').click()
    await expect(page.locator('.monaco-editor')).toBeVisible()
    expect(await editorText(page)).toContain('offline: true')
    await typeIntoEditor(page, '# typed offline\n')
    await page.keyboard.press('ControlOrMeta+s')
    await expect(dirtyMarkerOf(page, 'a.yml')).toHaveCount(0)
    expect(await readFile(join(root, 'a.yml'), 'utf8')).toContain('# typed offline')
    expect(outside).toEqual([])
  })
})

test('a file in a project without Git can be edited and saved', async ({ window: page }) => {
  const root = await tempDir('nogit-editor')
  await writeFile(join(root, 'site.yml'), 'a: 1\n')
  await openProject(page, root)
  await page.getByTestId('row-site.yml').click()
  await typeIntoEditor(page, '# no git here\n')
  await page.keyboard.press('ControlOrMeta+s')
  await expect(dirtyMarkerOf(page, 'site.yml')).toHaveCount(0)
  expect(await readFile(join(root, 'site.yml'), 'utf8')).toContain('# no git here')
})

test('saving shows up as a change in Git, in the tree', async ({ window: page }) => {
  const root = await projectWith({ 'site.yml': 'a: 1\n' })
  await openProject(page, root)
  await page.getByTestId('row-site.yml').click()
  await typeIntoEditor(page, '# edited\n')
  await page.keyboard.press('ControlOrMeta+s')
  await expect(page.getByTestId('row-site.yml').getByTestId('git-badge')).toHaveText('M', {
    timeout: 5000,
  })

  await git(root, 'add', '-A')
  await git(root, 'commit', '-q', '-m', 'edited')
  await expect(page.getByTestId('row-site.yml').getByTestId('git-badge')).toHaveCount(0, {
    timeout: 5000,
  })
})

test('closing the window with unsaved changes asks first, and "Weiter bearbeiten" keeps everything', async ({
  app,
  window: page,
}) => {
  const root = await projectWith({ 'a.yml': 'alpha: 1\n' })
  await openProject(page, root)
  await page.getByTestId('row-a.yml').click()
  await typeIntoEditor(page, '# unsaved\n')
  await expect(dirtyMarkerOf(page, 'a.yml')).toBeVisible()

  // The native question is replaced by one that answers "Weiter bearbeiten" and counts.
  const asked = await app.evaluate(async ({ dialog, BrowserWindow }) => {
    let count = 0
    let message = ''
    dialog.showMessageBoxSync = ((
      _window: unknown,
      options: { buttons: string[]; message: string },
    ) => {
      count++
      message = `${options.message} | ${options.buttons.join(' / ')}`
      return 0
    }) as typeof dialog.showMessageBoxSync
    BrowserWindow.getAllWindows()[0]!.close()
    await new Promise((resolve) => setTimeout(resolve, 1000))
    return { count, message, windows: BrowserWindow.getAllWindows().length }
  })

  expect(asked.count).toBe(1)
  expect(asked.message).toBe(
    'Es gibt ungespeicherte Änderungen. | Weiter bearbeiten / Änderungen verwerfen',
  )
  expect(asked.windows).toBe(1)
  await expect(dirtyMarkerOf(page, 'a.yml')).toBeVisible()
  expect(await editorText(page)).toContain('# unsaved')

  // Without unsaved changes it closes without asking.
  await page.keyboard.press('ControlOrMeta+s')
  await expect(dirtyMarkerOf(page, 'a.yml')).toHaveCount(0)
})

test('saving a YAML file removes spaces at the end of lines and ends the file with a line break', async ({
  window: page,
}) => {
  const root = await projectWith({ 'tidy.yml': 'a: 1   \nb: 2' })
  await openProject(page, root)
  await page.getByTestId('row-tidy.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()
  await page.locator('.monaco-editor .view-line', { hasText: 'b: 2' }).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' ')
  await page.keyboard.press('ControlOrMeta+s')
  await expect
    .poll(async () => readFile(join(root, 'tidy.yml'), 'utf8'), { timeout: 15_000 })
    .toBe('a: 1\nb: 2\n')
})
