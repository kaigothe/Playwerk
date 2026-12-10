import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

test('the clean-up report: what is left over, how certain, and a click to the place', async ({
  window: page,
}) => {
  test.setTimeout(120_000)
  const root = await repoWith({
    'inventory/hosts.yml': 'all:\n  hosts:\n    web1:\n      ansible_connection: local\n',
    'inventory/group_vars/all.yml': 'used_port: 80\nleftover: 1\n',
    'site.yml': [
      '- hosts: all',
      '  tasks:',
      '    - ansible.builtin.debug:',
      '        msg: "{{ used_port }}"',
      '',
    ].join('\n'),
    'roles/lonely/tasks/main.yml': '- ansible.builtin.ping:\n',
    'templates/orphan.j2': 'x\n',
  })
  await openProject(page, root)
  await page.getByTestId('nav-variables').click()
  await page.getByTestId('variables-tab-cleanup').click()
  await expect(page.getByTestId('cleanup-panel')).toBeVisible()

  const variable = page.locator('[data-testid="cleanup-finding"][data-name="leftover"]')
  await expect(variable).toBeVisible({ timeout: 30_000 })
  await expect(variable.getByTestId('cleanup-certainty')).toHaveText('sicher')
  await expect(page.locator('[data-testid="cleanup-finding"][data-name="used_port"]')).toHaveCount(
    0,
  )
  await expect(
    page.locator('[data-testid="cleanup-group"][data-kind="unused-role"]'),
  ).toContainText('lonely')
  await expect(
    page.locator('[data-testid="cleanup-group"][data-kind="unused-template"]'),
  ).toContainText('templates/orphan.j2')

  // The filter, and a click to the place.
  await page.getByTestId('cleanup-filter-kind').selectOption('unused-role')
  await expect(page.getByTestId('cleanup-finding')).toHaveCount(1)
  await page.getByTestId('cleanup-filter-kind').selectOption('')
  await variable.getByTestId('cleanup-open').click()
  await expect(page.getByTestId('nav-editor')).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.monaco-editor')).toBeVisible()

  // Taking a variable out: the preview shows the line, the click does it, the file changes.
  await page.getByTestId('nav-variables').click()
  await page.getByTestId('variables-tab-cleanup').click()
  const again = page.locator('[data-testid="cleanup-finding"][data-name="leftover"]')
  await again.getByTestId('cleanup-remove').click()
  await expect(page.getByTestId('cleanup-remove-preview')).toContainText('leftover: 1')
  await page.getByTestId('cleanup-remove-confirm').click()
  await expect(again).toHaveCount(0, { timeout: 30_000 })
  expect(await readFile(join(root, 'inventory/group_vars/all.yml'), 'utf8')).toBe('used_port: 80\n')

  // An exception with a reason: the role leaves the report, stands in the project file, and comes back.
  const role = page.locator('[data-testid="cleanup-finding"][data-name="lonely"]')
  await role.getByTestId('cleanup-ignore').click()
  await page.getByTestId('cleanup-ignore-reason').fill('Wird von einem anderen Projekt genutzt')
  await page.getByTestId('cleanup-ignore-confirm').click()
  await expect(role).toHaveCount(0, { timeout: 30_000 })
  const config = JSON.parse(await readFile(join(root, '.playwerk/project.json'), 'utf8'))
  expect(config.cleanup.ignore).toEqual([
    { kind: 'unused-role', name: 'lonely', reason: 'Wird von einem anderen Projekt genutzt' },
  ])
  await page.getByTestId('cleanup-exceptions').locator('summary').click()
  await page.getByTestId('cleanup-unignore').click()
  await expect(role).toBeVisible({ timeout: 30_000 })
})
