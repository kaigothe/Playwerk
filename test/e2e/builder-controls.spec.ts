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

const SITE = `- name: Web
  hosts: webserver
  become: true
  roles:
    - { role: nginx, nginx_port: 8443 }
  tasks:
    - name: Startseite
      ansible.builtin.template:
        src: index.html.j2
        dest: /var/www/index.html
`

test('the Baukasten cards, the control group and the variables of a template', async ({
  window: page,
}) => {
  test.setTimeout(240_000)
  const root = await repoWith({
    'site.yml': SITE,
    'templates/index.html.j2': '<h1>{{ server_name }}</h1>\nPort {{ nginx_port | default(80) }}\n',
    'roles/nginx/tasks/main.yml': '- name: Install\n  ansible.builtin.ping:\n',
  })
  await openProject(page, root)
  await page.getByTestId('nav-builder').click()
  await expect(page.getByTestId('builder-area')).toBeVisible()

  // The play and the role show their facts on the card.
  const play = page.locator('[data-testid="block-row"][data-type="play"]')
  await expect(play).toContainText('hosts: webserver', { timeout: 60_000 })
  await expect(play).toContainText('become: true')
  const role = page.locator('[data-testid="block-row"][data-type="role"][data-name="nginx"]')
  await expect(role).toContainText('1 Tasks · 0 Handler', { timeout: 30_000 })
  await expect(role.getByTestId('role-chip')).toHaveText('nginx_port: 8443')

  // A task of the template module shows its module and the variables of its template.
  await page
    .locator('[data-testid="block-row"][data-type="task"]')
    .filter({ hasText: 'Startseite' })
    .click()
  await expect(page.getByTestId('form-module')).toHaveText('ansible.builtin.template')
  const vars = page.getByTestId('template-variables')
  await expect(vars).toContainText('server_name', { timeout: 30_000 })
  await expect(vars).toContainText('nginx_port')
  await expect(page.getByTestId('properties-save-snippet')).toBeVisible()
  await expect(page.getByTestId('properties-extract-role')).toBeDisabled()

  // The control group: a block with an error branch, and a handler.
  await page
    .locator('[data-testid="control-entry"][data-control="block-rescue"]')
    .getByTestId('control-add')
    .click()
  await expect(page.locator('[data-testid="block-row"][data-type="block"]')).toHaveCount(1, {
    timeout: 30_000,
  })
  await expect(page.locator('[data-testid="block-section"][data-section="rescue"]')).toHaveCount(1)
  await page
    .locator('[data-testid="control-entry"][data-control="handler"]')
    .getByTestId('control-add')
    .click()
  await expect(page.locator('[data-testid="block-row"][data-type="handler"]')).toHaveCount(1, {
    timeout: 30_000,
  })

  // Saved, the file is valid and has all of it.
  await page.getByTestId('builder-area-save').click()
  await expect(page.getByTestId('builder-area-dirty')).toHaveCount(0)
  const onDisk = await readFile(join(root, 'site.yml'), 'utf8')
  expect(onDisk).toContain('block:')
  expect(onDisk).toContain('rescue:')
  expect(onDisk).toContain('handlers:')
  execFileSync('ansible-playbook', ['--syntax-check', 'site.yml'], { cwd: root, stdio: 'ignore' })

  // "Values per host" leads to the variables.
  await page
    .locator('[data-testid="block-row"][data-type="task"]')
    .filter({ hasText: 'Startseite' })
    .click()
  await page.getByTestId('template-values').click()
  await expect(page.getByTestId('nav-variables')).toHaveAttribute('aria-current', 'page')
})
