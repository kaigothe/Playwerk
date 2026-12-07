import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

const has = (command: string) => {
  try {
    execFileSync(command, ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

test.skip(!has('ansible-doc') && !process.env['CI'], 'ansible is not installed')

test('a playbook built with clicks only: a play, two tasks and a handler, valid YAML, undo from the editor', async ({
  window: page,
}) => {
  test.setTimeout(240_000)
  // A small window, like the one of the CI runners: the side panel then goes below the flow.
  await page.setViewportSize({ width: 900, height: 600 })
  const root = await repoWith({ 'neu.yml': '' })
  await openProject(page, root)
  await page.getByTestId('row-neu.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()
  await page.getByTestId('view-builder').click()
  await expect(page.getByTestId('builder-empty')).toBeVisible()

  // A play.
  await page.getByTestId('builder-add-play').click()
  await expect(
    page.getByTestId('block-row').filter({ has: page.getByText('Neues Play') }),
  ).toHaveCount(1)
  const rows = page.getByTestId('block-row')

  // A task from the palette (its documentation is read for the example and the form).
  await page.getByTestId('builder-tab-palette').click()
  await page.locator('[data-module="ansible.builtin.copy"]').getByTestId('palette-add-task').click()
  await expect(rows.filter({ hasText: 'ansible.builtin.copy' })).toHaveCount(1, { timeout: 60_000 })
  // The new block is selected and its form is open: the module's parameters and the task's keywords.
  await expect(page.getByTestId('task-form')).toBeVisible()
  await expect(page.locator('[data-field="dest"] label')).toContainText('*')
  await page.getByTestId('field-name').first().fill('Copy motd')
  await page.getByTestId('field-name').first().blur()
  await expect(rows.filter({ hasText: 'Copy motd' })).toHaveCount(1)
  await page.locator('[data-field="dest"]').getByTestId('field-dest').fill('/etc/motd')
  await page.locator('[data-field="dest"]').getByTestId('field-dest').blur()
  await page
    .locator('[data-field="when"]')
    .getByTestId('field-when')
    .fill("ansible_os_family == 'Debian'")
  await page.locator('[data-field="when"]').getByTestId('field-when').blur()
  await page.locator('[data-field="tags"]').getByTestId('field-tags').fill('web\nmotd')
  await page.locator('[data-field="tags"]').getByTestId('field-tags').blur()
  await page.locator('[data-field="become"]').getByTestId('field-become').selectOption('true')
  await expect(page.locator('[data-field="become"]').getByTestId('field-become')).toHaveValue(
    'true',
  )

  // A required field that is emptied is reported, a number that is none is refused.
  await page.locator('[data-field="dest"]').getByTestId('field-dest').fill('')
  await page.locator('[data-field="dest"]').getByTestId('field-dest').blur()
  await expect(page.locator('[data-field="dest"]').getByTestId('field-problem')).toBeVisible()
  await page.locator('[data-field="dest"]').getByTestId('field-dest').fill('/etc/motd')
  await page.locator('[data-field="dest"]').getByTestId('field-dest').blur()
  await expect(page.locator('[data-field="dest"]').getByTestId('field-problem')).toHaveCount(0)

  // A second task, dragged from the palette to the end of the tasks.
  await page.getByTestId('builder-tab-palette').click()
  const debug = page.locator('[data-module="ansible.builtin.debug"]')
  await debug.dragTo(page.locator('[data-section="tasks"] [data-testid="drop-zone"]').last())
  await expect(rows.filter({ hasText: 'ansible.builtin.debug' })).toHaveCount(1, {
    timeout: 60_000,
  })

  // The order is changed with the keyboard: the second task one place up.
  const debugRow = rows.filter({ hasText: 'ansible.builtin.debug' })
  await debugRow.focus()
  await page.keyboard.press('Alt+ArrowUp')
  await expect(
    page.locator('[data-section="tasks"] [data-testid="block-row"]').first(),
  ).toContainText('ansible.builtin.debug')
  // And back, by dragging it below the other one.
  await debugRow.dragTo(page.locator('[data-section="tasks"] [data-testid="drop-zone"]').last())
  await expect(
    page.locator('[data-section="tasks"] [data-testid="block-row"]').first(),
  ).toContainText('Copy motd')

  // A handler.
  await page.getByTestId('builder-tab-palette').click()
  await page
    .locator('[data-module="ansible.builtin.service"]')
    .getByTestId('palette-add-handler')
    .click()
  await expect(page.locator('[data-section="handlers"] [data-testid="block-row"]')).toHaveCount(1, {
    timeout: 60_000,
  })

  // Back to the text: valid YAML with what was clicked.
  await page.getByTestId('view-editor').click()
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('ansible.builtin.copy:')
  // The editor's own undo takes back what the builder did (the handler was the last step), redo brings it back.
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('handlers:')
  await page.locator('.monaco-editor .view-lines').click()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.locator('.monaco-editor .view-lines')).not.toContainText('handlers:')
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('handlers:')
  await page.keyboard.press('ControlOrMeta+s')
  await expect
    .poll(async () => (await readFile(join(root, 'neu.yml'), 'utf8')).includes('handlers:'))
    .toBe(true)
  const text = await readFile(join(root, 'neu.yml'), 'utf8')
  const [play] = parse(text) as Array<{
    name: string
    hosts: string
    tasks: Array<Record<string, unknown>>
    handlers: Array<Record<string, unknown>>
  }>
  expect(play!.name).toBe('Neues Play')
  expect(play!.hosts).toBe('all')
  expect(play!.tasks).toHaveLength(2)
  expect(play!.tasks[0]).toMatchObject({
    name: 'Copy motd',
    when: "ansible_os_family == 'Debian'",
    tags: ['web', 'motd'],
    become: true,
    'ansible.builtin.copy': { dest: '/etc/motd' },
  })
  expect(Object.keys(play!.tasks[1]!)).toContain('ansible.builtin.debug')
  expect(play!.handlers).toHaveLength(1)
  expect(Object.keys(play!.handlers[0]!)).toContain('ansible.builtin.service')
  // Ansible agrees.
  execFileSync('ansible-playbook', ['--syntax-check', '-i', 'localhost,', join(root, 'neu.yml')], {
    stdio: 'pipe',
  })
})
