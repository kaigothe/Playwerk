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
})
