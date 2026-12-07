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

test('a snippet is saved from a block, and put into another playbook with its placeholders filled in', async ({
  window: page,
}) => {
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  const root = await repoWith({
    'a.yml':
      '- name: Web\n  hosts: all\n  tasks:\n    - name: Install nginx\n      ansible.builtin.apt:\n        name: nginx\n        state: present\n',
    'b.yml':
      '- name: Other\n  hosts: db\n  tasks:\n    - name: Ping\n      ansible.builtin.ping:\n',
  })
  await openProject(page, root)

  // Save the task of a.yml as a team snippet, with a placeholder for the package.
  await page.getByTestId('row-a.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()
  await page.getByTestId('view-builder').click()
  await page.getByTestId('block-row').filter({ hasText: 'Install nginx' }).click()
  await page.getByTestId('builder-save-snippet').click()
  const dialog = page.getByTestId('snippet-save-dialog')
  await expect(dialog).toBeVisible()
  // The block's lines are there, moved to column 0.
  await expect(page.getByTestId('snippet-body')).toHaveValue(
    /^- name: Install nginx\n {2}ansible\.builtin\.apt:/,
  )
  await page.getByTestId('snippet-name').fill('Paket installieren')
  await page.getByTestId('snippet-description').fill('Ein Paket mit apt')
  await page
    .getByTestId('snippet-body')
    .fill(
      '- name: Install ${1:nginx}\n  ansible.builtin.apt:\n    name: ${1:nginx}\n    state: ${2:present}\n',
    )
  await expect(page.getByTestId('snippet-body-hint')).toContainText('2 Platzhalter')
  await page.getByTestId('snippet-scope-team').check()
  await page.getByTestId('snippet-save').click()
  await expect(dialog).toHaveCount(0)
  // In the repository, where the whole team has it.
  const file = await readFile(join(root, '.playwerk/snippets/paket-installieren.yml'), 'utf8')
  expect(parse(file)).toMatchObject({
    name: 'Paket installieren',
    description: 'Ein Paket mit apt',
  })

  // In another playbook: from the palette, the placeholders are asked for.
  await page.getByTestId('view-editor').click()
  await page.getByTestId('row-b.yml').click()
  await page.getByTestId('view-builder').click()
  await page.getByTestId('builder-tab-palette').click()
  const entry = page.getByTestId('snippet-entry').filter({ hasText: 'Paket installieren' })
  await expect(entry).toBeVisible()
  await entry.getByTestId('snippet-insert').click()
  await expect(page.getByTestId('snippet-fill-dialog')).toBeVisible()
  // The defaults are there; one is changed.
  await expect(page.getByTestId('snippet-fill-1')).toHaveValue('nginx')
  await page.getByTestId('snippet-fill-1').fill('caddy')
  await page.getByTestId('snippet-fill-insert').click()
  await expect(page.getByTestId('block-row').filter({ hasText: 'Install caddy' })).toHaveCount(1)

  // The text has it, filled in, and is valid YAML.
  await page.getByTestId('view-editor').click()
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('Install caddy')
  await page.keyboard.press('ControlOrMeta+s')
  await expect
    .poll(async () => (await readFile(join(root, 'b.yml'), 'utf8')).includes('Install caddy'))
    .toBe(true)
  const play = (
    parse(await readFile(join(root, 'b.yml'), 'utf8')) as Array<{
      tasks: Array<Record<string, unknown>>
    }>
  )[0]!
  expect(play.tasks).toHaveLength(2)
  expect(play.tasks[1]).toMatchObject({
    name: 'Install caddy',
    'ansible.builtin.apt': { name: 'caddy', state: 'present' },
  })
  if (has('ansible-playbook'))
    execFileSync('ansible-playbook', ['--syntax-check', '-i', 'localhost,', join(root, 'b.yml')], {
      stdio: 'pipe',
    })
  expect(await readFile(join(root, 'b.yml'), 'utf8')).not.toContain('$')

  // From the command palette too, into the open file, at the cursor.
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByTestId('palette-input').fill('Snippet einfügen: Paket')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('snippet-fill-dialog')).toBeVisible()
  await page.getByTestId('snippet-fill-1').fill('apache2')
  await page.getByTestId('snippet-fill-insert').click()
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('Install apache2')
})

test('a snippet is offered in the completion list of the editor and comes with tab stops for its placeholders', async ({
  window: page,
}) => {
  const root = await repoWith({
    'c.yml': '- name: C\n  hosts: all\n  tasks:\n    - name: X\n      ansible.builtin.ping:\n',
    '.playwerk/snippets/paket.yml':
      'name: Paket installieren\nbody: |\n  - name: Install ${1:nginx}\n    ansible.builtin.apt:\n      name: ${1:nginx}\n      state: present\n',
  })
  await openProject(page, root)
  await page.getByTestId('row-c.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()
  const view = page.locator('.monaco-editor .view-lines')
  await page.locator('.monaco-editor .view-line', { hasText: 'ansible.builtin.ping' }).click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  // Back to the indent of the tasks.
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.type('Paket')
  await page.keyboard.press('ControlOrMeta+Space')
  const widget = page.locator('.suggest-widget')
  await expect(widget).toContainText('Paket installieren')
  await page.keyboard.press('Enter')
  await expect(view).toContainText('Install nginx')
  // The first tab stop is selected: typing replaces "nginx" in both places.
  await page.keyboard.type('caddy')
  await expect(view).toContainText(/Install\scaddy/)
  await expect(view).toContainText(/name:\scaddy/)
})
