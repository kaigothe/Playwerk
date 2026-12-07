import { execFileSync } from 'node:child_process'
import { cp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { git, tempDir } from './git'

const fixture = resolve(import.meta.dirname, '../fixtures/projekt-basis')
const has = (command: string) => {
  try {
    execFileSync(command, ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

test.skip(!has('ansible-playbook') && !process.env['CI'], 'ansible is not installed')

test('v0.4 end to end: build a playbook with clicks, comment it in the editor, check, run, find it in the history', async ({
  window: page,
}) => {
  test.setTimeout(360_000)
  await page.setViewportSize({ width: 900, height: 600 })
  const root = await tempDir('v04')
  await cp(fixture, root, { recursive: true })
  // An empty play on this computer: everything else is clicked.
  await writeFile(
    join(root, 'neu.yml'),
    '- name: Neues Play\n  hosts: localhost\n  connection: local\n  gather_facts: false\n',
  )
  await git(root, 'init', '-q')
  await git(root, 'add', '-A')
  await git(root, 'commit', '-q', '-m', 'start')
  await openProject(page, root)

  // 1. Build: a task from the palette, its parameters in the form.
  await page.getByTestId('row-neu.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()
  await page.getByTestId('view-builder').click()
  await page.getByTestId('builder-tab-palette').click()
  await page
    .locator('[data-module="ansible.builtin.debug"]')
    .getByTestId('palette-add-task')
    .click()
  const rows = page.getByTestId('block-row')
  await expect(rows.filter({ hasText: 'ansible.builtin.debug' })).toHaveCount(1, {
    timeout: 60_000,
  })
  await page.getByTestId('field-name').first().fill('Say hello')
  await page.getByTestId('field-name').first().blur()
  await page.locator('[data-field="msg"]').getByTestId('field-msg').fill('hello from the builder')
  await page.locator('[data-field="msg"]').getByTestId('field-msg').blur()
  await expect(rows.filter({ hasText: 'Say hello' })).toHaveCount(1)

  // 2. Comment in the editor; the builder keeps what was clicked.
  await page.getByTestId('view-editor').click()
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('hello from the builder')
  await page.locator('.monaco-editor .view-lines').click()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.type('# Built with clicks, commented by hand')
  await page.keyboard.press('Enter')
  await page.keyboard.press('ControlOrMeta+s')
  await expect
    .poll(async () => (await readFile(join(root, 'neu.yml'), 'utf8')).includes('# Built with'))
    .toBe(true)
  await page.getByTestId('view-builder').click()
  await expect(rows.filter({ hasText: 'Say hello' })).toHaveCount(1)
  execFileSync('ansible-playbook', ['--syntax-check', '-i', 'localhost,', join(root, 'neu.yml')], {
    stdio: 'pipe',
  })

  // 3. Check run, then the real run.
  await page.getByTestId('nav-run').click()
  await page.getByTestId('run-playbook').selectOption('neu.yml')
  await page.getByTestId('run-mode-check').check()
  await page.getByTestId('run-start').click()
  await expect(page.getByTestId('run-new')).toBeVisible({ timeout: 120_000 })
  await expect(page.getByTestId('run-status')).toHaveAttribute('data-outcome', 'success')
  await page.getByTestId('run-new').click()
  await page.getByTestId('run-playbook').selectOption('neu.yml')
  await page.getByTestId('run-mode-run').check()
  page.once('dialog', (dialog) => void dialog.accept())
  await page.getByTestId('run-start').click()
  await expect(page.getByTestId('run-new')).toBeVisible({ timeout: 120_000 })
  await expect(page.getByTestId('run-status')).toHaveAttribute('data-outcome', 'success')

  // 4. Both runs are in the history.
  await page.getByTestId('run-tab-history').click()
  const history = page.getByTestId('history-row')
  await expect(history).toHaveCount(2)
  await history.nth(0).getByTestId('history-open').click()
  await expect(page.getByTestId('run-task').filter({ hasText: 'Say hello' })).toBeVisible()
})
