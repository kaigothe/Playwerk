import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

test('the module explorer finds a module, shows its documentation and puts an example task into the open file', async ({
  window: page,
}) => {
  // Reading all modules of a big Ansible installation takes a while; the search works from the names on.
  test.setTimeout(300_000)
  const root = await repoWith({
    'site.yml': '- hosts: all\n  tasks:\n    - name: Ping\n      ansible.builtin.ping:\n',
  })
  await openProject(page, root)
  await page.getByTestId('row-site.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()

  await page.getByTestId('nav-modules').click()
  await expect(page.getByTestId('modules-view')).toBeVisible()
  await page.getByTestId('modules-search').fill('copy')
  const hit = page.getByTestId('module-hit-ansible.builtin.copy')
  await expect(hit).toBeVisible({ timeout: 240_000 })
  // The module itself comes before the ones that only mention it.
  await expect(page.getByTestId('modules-hits').locator('button').first()).toHaveAttribute(
    'data-testid',
    'module-hit-ansible.builtin.copy',
  )

  await hit.click()
  await expect(page.getByTestId('module-title')).toHaveText('ansible.builtin.copy')
  await expect(page.getByTestId('option-dest')).toContainText('Pflicht')
  await expect(page.getByTestId('module-examples')).toContainText('ansible.builtin.copy')

  // Into the open file: below the task the cursor was in, at the indent of the tasks.
  await page.getByTestId('module-insert').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('ansible.builtin.copy:')
  await page.keyboard.press('ControlOrMeta+s')
  await expect
    .poll(async () =>
      (await readFile(join(root, 'site.yml'), 'utf8')).includes('ansible.builtin.copy:'),
    )
    .toBe(true)
  const play = (
    parse(await readFile(join(root, 'site.yml'), 'utf8')) as Array<{
      tasks: Array<Record<string, unknown>>
    }>
  )[0]!
  expect(play.tasks).toHaveLength(2)
  expect(play.tasks[0]).toHaveProperty('name', 'Ping')
  expect(play.tasks[1]).toHaveProperty(['ansible.builtin.copy'])
})

test('a file that is no YAML file says so instead of taking the task', async ({ window: page }) => {
  test.setTimeout(300_000)
  const root = await repoWith({ 'notes.md': '# notes\n' })
  await openProject(page, root)
  await page.getByTestId('row-notes.md').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()
  await page.getByTestId('nav-modules').click()
  await page.getByTestId('modules-search').fill('ping')
  const hit = page.getByTestId('module-hit-ansible.builtin.ping')
  await expect(hit).toBeVisible({ timeout: 240_000 })
  await hit.click()
  await page.getByTestId('module-insert').click()
  await expect(page.getByTestId('module-insert-notice')).toContainText('keine YAML-Datei')
  expect(await readFile(join(root, 'notes.md'), 'utf8')).toBe('# notes\n')
})
