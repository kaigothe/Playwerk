import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

test('the context menu of the file tree: new, copy, cut, paste, and a new role in roles', async ({
  window: page,
}) => {
  const root = await repoWith({
    'site.yml': '- hosts: all\n',
    'roles/common/tasks/main.yml': '---\n',
    'docs/README.md': 'docs\n',
  })
  await openProject(page, root)
  const row = (path: string) => page.getByTestId(`row-${path}`)
  const menu = page.getByTestId('explorer-menu')

  // A file: no "new role"; it has the usual entries.
  await row('site.yml').click({ button: 'right' })
  await expect(menu).toBeVisible()
  await expect(page.getByTestId('menu-new-role')).toHaveCount(0)
  for (const id of ['new-file', 'new-folder', 'copy', 'cut', 'paste', 'rename', 'delete', 'reveal'])
    await expect(page.getByTestId(`menu-${id}`)).toBeVisible()
  await expect(page.getByTestId('menu-paste')).toHaveAttribute('data-disabled', '')

  // Copy, then paste next to it: the copy gets a free name.
  await page.getByTestId('menu-copy').click()
  await row('site.yml').click({ button: 'right' })
  await page.getByTestId('menu-paste').click()
  await expect(row('site copy.yml')).toBeVisible()
  expect(await readFile(join(root, 'site copy.yml'), 'utf8')).toBe('- hosts: all\n')

  // Cut a file and paste it into a folder: it moves.
  await row('site copy.yml').click({ button: 'right' })
  await page.getByTestId('menu-cut').click()
  await row('docs').click({ button: 'right' })
  await page.getByTestId('menu-paste').click()
  await expect(row('docs/site copy.yml')).toBeVisible()
  expect(await exists(join(root, 'site copy.yml'))).toBe(false)

  // New folder in a folder, from its menu.
  await row('docs').click({ button: 'right' })
  await page.getByTestId('menu-new-folder').click()
  await page.getByLabel('Name').fill('images')
  await page.getByRole('button', { name: 'Anlegen' }).click()
  await expect(row('docs/images')).toBeVisible()

  // The roles folder offers a new role; the name is asked in a dialog.
  await row('roles').click({ button: 'right' })
  await page.getByTestId('menu-new-role').click()
  const dialog = page.getByTestId('name-dialog')
  await expect(dialog).toBeVisible()
  await page.getByLabel('Name').fill('Web-Server')
  await expect(page.getByRole('button', { name: 'Rolle anlegen' })).toBeDisabled()
  await page.getByLabel('Name').fill('web_server')
  await page.getByRole('button', { name: 'Rolle anlegen' }).click()
  await expect(dialog).toBeHidden()
  await expect(row('roles/web_server')).toBeVisible()
  for (const file of [
    'tasks/main.yml',
    'handlers/main.yml',
    'defaults/main.yml',
    'vars/main.yml',
    'meta/main.yml',
    'README.md',
  ])
    expect(await exists(join(root, 'roles/web_server', file))).toBe(true)
  expect(await exists(join(root, 'roles/web_server/templates'))).toBe(true)

  // A role that exists is not created again, and says so.
  await row('roles').click({ button: 'right' })
  await page.getByTestId('menu-new-role').click()
  await page.getByLabel('Name').fill('web_server')
  await page.getByRole('button', { name: 'Rolle anlegen' }).click()
  await expect(page.getByTestId('name-error')).toBeVisible()
  await page.getByRole('button', { name: 'Abbrechen' }).click()

  // Delete asks first, like the button of the toolbar.
  await row('docs/images').click({ button: 'right' })
  await page.getByTestId('menu-delete').click()
  await expect(page.getByTestId('trash-dialog')).toBeVisible()
  await page.getByRole('button', { name: 'Abbrechen' }).click()

  // The empty part of the tree has a menu for the project folder.
  await page.getByTestId('explorer-scroll').click({ button: 'right', position: { x: 100, y: 500 } })
  await expect(page.getByTestId('menu-new-file')).toBeVisible()
  await expect(page.getByTestId('menu-rename')).toHaveCount(0)
  await page.screenshot({ path: process.env['PW_SHOT'] ?? 'test-results/menu.png' })
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
})
