import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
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

test('roles of the project in the Baukasten: from the palette into the play, their variables in the form', async ({
  window: page,
}) => {
  test.setTimeout(240_000)
  const root = await repoWith({
    'site.yml':
      '- name: Web\n  hosts: all\n  tasks:\n    - name: Ping\n      ansible.builtin.ping:\n',
    'roles/nginx/tasks/main.yml':
      '- name: Install\n  ansible.builtin.ping:\n- name: Start\n  ansible.builtin.ping:\n',
    'roles/nginx/handlers/main.yml': '- name: Reload\n  ansible.builtin.ping:\n',
    'roles/nginx/defaults/main.yml': 'nginx_port: 80\nnginx_tls: false\n',
    'roles/users/tasks/main.yml': '- name: Add\n  ansible.builtin.ping:\n',
  })
  await openProject(page, root)
  await page.getByTestId('nav-builder').click()
  await expect(page.getByTestId('builder-area')).toBeVisible()

  // The palette lists the roles of the project with what they hold.
  const entry = page.locator('[data-testid="role-entry"][data-role="nginx"]')
  await expect(entry).toContainText('2 Tasks · 1 Handler', { timeout: 30_000 })
  await expect(page.locator('[data-testid="role-entry"][data-role="users"]')).toBeVisible()

  // A click puts it into the play's `roles:`; it is selected and its form is shown.
  await entry.getByTestId('role-add').click()
  const row = page.locator('[data-testid="block-row"][data-type="role"][data-name="nginx"]')
  await expect(row).toHaveCount(1, { timeout: 30_000 })
  await expect(page.getByTestId('role-form')).toBeVisible()
  await expect(page.getByTestId('role-name')).toHaveText('nginx')

  // The role's own variables can be taken over, new ones set, and a condition added.
  await page
    .locator('[data-testid="role-offered"][data-name="nginx_port"]')
    .getByTestId('role-offered-take')
    .click()
  await expect(page.locator('[data-testid="role-variable"][data-name="nginx_port"]')).toBeVisible()
  await page.getByTestId('role-new-name').fill('nginx_user')
  await page.getByTestId('role-new-value').fill('www')
  await page.getByTestId('role-new-add').click()
  await expect(page.locator('[data-testid="role-variable"][data-name="nginx_user"]')).toBeVisible()
  await page.getByTestId('role-when').fill('nginx_tls')
  await page.getByTestId('role-when').blur()
  await expect(page.getByTestId('role-when')).toHaveValue('nginx_tls')

  // A second role, moved above the first with the keyboard-free buttons.
  await page
    .locator('[data-testid="role-entry"][data-role="users"]')
    .getByTestId('role-add')
    .click()
  await expect(page.locator('[data-testid="block-row"][data-type="role"]')).toHaveCount(2)
  await page.getByTestId('builder-up').click()
  await expect(page.locator('[data-testid="block-row"][data-type="role"]').first()).toHaveAttribute(
    'data-name',
    'users',
  )

  // Saved, the file has what was clicked, and the rest is untouched.
  await page.getByTestId('builder-area-save').click()
  await expect(page.getByTestId('builder-area-dirty')).toHaveCount(0)
  const onDisk = await readFile(join(root, 'site.yml'), 'utf8')
  expect(onDisk).toContain('roles:')
  expect(onDisk).toMatch(
    /- role: users\n\s+- role: nginx\n\s+nginx_port: 80\n\s+nginx_user: www\n\s+when: nginx_tls/,
  )
  expect(onDisk).toContain('    - name: Ping\n      ansible.builtin.ping:')
})
