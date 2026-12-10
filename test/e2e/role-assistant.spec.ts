import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

test('role assistant: answers, preview of every file, role in the file tree', async ({
  window: page,
}) => {
  const root = await repoWith({
    'site.yml': '- hosts: all\n',
    'roles/common/tasks/main.yml': '---\n',
  })
  await openProject(page, root)
  await page.getByTestId('row-roles').click({ button: 'right' })
  await page.getByTestId('menu-role-assistant').click()
  const dialog = page.getByTestId('role-assistant')
  await expect(dialog).toBeVisible()

  await expect(page.getByTestId('ra-next')).toBeDisabled()
  await page.getByTestId('ra-name').fill('Web-Server')
  await expect(page.getByTestId('ra-problems')).toBeVisible()
  await expect(page.getByTestId('ra-next')).toBeDisabled()
  await page.getByTestId('ra-name').fill('webserver')
  await page.getByTestId('ra-purpose').fill('Installs the web server.')
  await page.getByTestId('ra-add-variable').click()
  await page.getByTestId('ra-var-name-0').fill('port')
  await expect(page.getByTestId('ra-prefix-0')).toBeVisible()
  await page.getByTestId('ra-var-name-0').fill('webserver_port')
  await expect(page.getByTestId('ra-prefix-0')).toHaveCount(0)
  await page.getByTestId('ra-var-type-0').selectOption('int')
  await page.getByTestId('ra-var-default-0').fill('80')
  await page.getByTestId('ra-var-description-0').fill('The port the server listens on.')

  await page.getByTestId('ra-next').click()
  await expect(page.getByTestId('ra-preview')).toBeVisible()
  // Nothing is written yet.
  await expect(
    stat(join(root, 'roles/webserver')).then(
      () => true,
      () => false,
    ),
  ).resolves.toBe(false)
  await page.getByTestId('ra-file-0').click()
  await expect(page.getByTestId('ra-file-content')).toContainText('webserver_port: 80')

  await page.getByTestId('ra-create').click()
  await expect(dialog).toBeHidden()
  await expect(page.getByTestId('row-roles/webserver')).toBeVisible()
  const specs = await readFile(join(root, 'roles/webserver/meta/argument_specs.yml'), 'utf8')
  expect(specs).toContain('webserver_port:')
  expect(specs).toContain('type: int')
  const defaults = await readFile(join(root, 'roles/webserver/defaults/main.yml'), 'utf8')
  expect(defaults).toContain('#| The port the server listens on.\nwebserver_port: 80')

  // The same name again: nothing is overwritten and the dialog says so.
  await page.getByTestId('row-roles').click({ button: 'right' })
  await page.getByTestId('menu-role-assistant').click()
  await page.getByTestId('ra-name').fill('webserver')
  await page.getByTestId('ra-next').click()
  await page.getByTestId('ra-create').click()
  await expect(page.getByTestId('ra-error')).toBeVisible()
})
