import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

/*
 * A new role from the Baukasten (M8-08): "New role …" in the palette asks for the name, makes the
 * role, puts it into the play and selects it.
 */
const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  )

const playbook =
  '- name: Web\n  hosts: all\n  tasks:\n    - name: Ping\n      ansible.builtin.ping:\n'

test('a new role with a name is made from the palette, put into the play and selected', async ({
  window: page,
}) => {
  test.setTimeout(120_000)
  const root = await repoWith({ 'site.yml': playbook })
  await openProject(page, root)
  await page.getByTestId('nav-builder').click()
  await expect(page.getByTestId('builder-area')).toBeVisible()

  // The project has no folder `roles` yet: it is made with the role.
  expect(await exists(join(root, 'roles'))).toBe(false)
  await page.getByTestId('role-new').click()
  await expect(page.getByTestId('name-dialog')).toBeVisible()

  // A name with a space is refused, with the hint; a good one is taken.
  const input = page.getByTestId('name-dialog').getByRole('textbox')
  await input.fill('web server')
  await expect(page.getByTestId('role-hint')).toHaveClass(/text-destructive/)
  await expect(
    page.getByTestId('name-dialog').getByRole('button', { name: 'Rolle anlegen' }),
  ).toBeDisabled()
  await input.fill('webserver')
  await page.getByTestId('name-dialog').getByRole('button', { name: 'Rolle anlegen' }).click()
  await expect(page.getByTestId('name-dialog')).toHaveCount(0)

  expect(await exists(join(root, 'roles/webserver/tasks/main.yml'))).toBe(true)
  const row = page.locator('[data-testid="block-row"][data-type="role"][data-name="webserver"]')
  await expect(row).toHaveCount(1, { timeout: 30_000 })
  await expect(page.getByTestId('role-form')).toBeVisible()
  await expect(page.getByTestId('role-name')).toHaveText('webserver')
  await expect(page.locator('[data-testid="role-entry"][data-role="webserver"]')).toBeVisible()
  await expect(page.getByTestId('explorer')).toContainText('webserver')
})

test('an existing name is refused and nothing is overwritten', async ({ window: page }) => {
  test.setTimeout(120_000)
  const root = await repoWith({
    'site.yml': playbook,
    'roles/webserver/tasks/main.yml': '- name: Mine\n  ansible.builtin.ping:\n',
  })
  await openProject(page, root)
  await page.getByTestId('nav-builder').click()
  await expect(page.getByTestId('builder-area')).toBeVisible()
  await page.getByTestId('role-new').click()
  await page.getByTestId('name-dialog').getByRole('textbox').fill('webserver')
  await page.getByTestId('name-dialog').getByRole('button', { name: 'Rolle anlegen' }).click()
  await expect(page.getByTestId('name-error')).toBeVisible()
  await expect(page.getByTestId('name-dialog')).toBeVisible()
  expect(await readFile(join(root, 'roles/webserver/tasks/main.yml'), 'utf8')).toContain('Mine')
  expect(await readFile(join(root, 'site.yml'), 'utf8')).not.toContain('role: webserver')
})

test('the way over to the assistant works from the Baukasten, too', async ({ window: page }) => {
  test.setTimeout(120_000)
  const root = await repoWith({ 'site.yml': playbook })
  await openProject(page, root)
  await page.getByTestId('nav-builder').click()
  await expect(page.getByTestId('builder-area')).toBeVisible()
  await page.getByTestId('role-new').click()
  await page.getByTestId('role-with-assistant').click()
  await page.getByTestId('ra-name').fill('assisted')
  await page.getByTestId('ra-next').click()
  await page.getByTestId('ra-create').click()
  await expect(
    page.locator('[data-testid="block-row"][data-type="role"][data-name="assisted"]'),
  ).toHaveCount(1, { timeout: 30_000 })
  expect(await exists(join(root, 'roles/assisted'))).toBe(true)
  await expect(page.getByTestId('role-name')).toHaveText('assisted')
})
