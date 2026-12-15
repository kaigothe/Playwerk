import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

test('F2 renames a variable in the whole project: preview, leaving a file out, applying, taking it back', async ({
  window: page,
}) => {
  const root = await repoWith({
    'site.yml': 'port: 80\nurl: "http://x:{{ port }}"\n',
    'group_vars/all.yml': 'port: 8080\n',
    'notes.yml': 'text: port is not a variable here\n',
  })
  await openProject(page, root)
  await page.getByTestId('nav-editor').click()
  await page.getByTestId('row-site.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()

  // The cursor stands on `port` in the first line: F2 asks to rename it.
  await page.locator('.monaco-editor .native-edit-context').focus()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.press('F2')
  const dialog = page.getByTestId('rename-dialog')
  await expect(dialog).toBeVisible()
  await expect(page.getByTestId('rename-from')).toHaveValue('port')

  await page.getByTestId('rename-to').fill('http_port')
  await page.getByTestId('rename-to').press('Enter')
  await expect(page.getByTestId('rename-summary')).toContainText('3 von 3 Stellen in 2 Dateien')
  // The text in notes.yml is no place of the variable.
  await expect(dialog).not.toContainText('notes.yml')

  // The group variable stays as it is.
  await page.getByLabel('Alle Stellen in group_vars/all.yml').uncheck()
  await expect(page.getByTestId('rename-apply')).toHaveText('Umbenennen (2)')
  await page.getByTestId('rename-apply').click()
  await expect(page.getByTestId('rename-result')).toContainText('2 Stellen in 1 Dateien')

  expect(await readFile(join(root, 'site.yml'), 'utf8')).toBe(
    'http_port: 80\nurl: "http://x:{{ http_port }}"\n',
  )
  expect(await readFile(join(root, 'group_vars/all.yml'), 'utf8')).toBe('port: 8080\n')

  // The open file shows the new text (it was clean, so it follows the disk).
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('http_port: 80', {
    timeout: 15_000,
  })

  await page.getByTestId('rename-undo').click()
  await expect(page.getByTestId('rename-result')).toContainText('rückgängig')
  expect(await readFile(join(root, 'site.yml'), 'utf8')).toBe(
    'port: 80\nurl: "http://x:{{ port }}"\n',
  )
  await page.getByTestId('rename-close').click()
  await expect(dialog).toHaveCount(0)
})
