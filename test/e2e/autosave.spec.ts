import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

test('with auto save "after a pause" a changed file is written without saving by hand', async ({
  window: page,
}) => {
  const root = await repoWith({ 'site.yml': 'a: 1\n' })
  await openProject(page, root)

  await page.getByTestId('nav-settings').click()
  await page.getByTestId('settings-category-editor').click()
  await page.getByTestId('settings-autosave').selectOption('afterDelay')
  await page.getByTestId('settings-autosave-delay').fill('300')
  await expect(page.getByTestId('settings-autosave-delay')).toHaveValue('300')

  await page.getByTestId('nav-editor').click()
  await page.getByTestId('row-site.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()
  await page.locator('.monaco-editor .native-edit-context').focus()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.type('b: 2\n')

  await expect
    .poll(async () => readFile(join(root, 'site.yml'), 'utf8'), { timeout: 10_000 })
    .toBe('b: 2\na: 1\n')
  await expect(page.getByTestId('tab-site.yml').getByTestId('dirty-marker')).toHaveCount(0)

  // Switched off again: a change stays unsaved.
  await page.getByTestId('nav-settings').click()
  await page.getByTestId('settings-category-editor').click()
  await page.getByTestId('settings-autosave').selectOption('off')
  await page.getByTestId('nav-editor').click()
  await page.locator('.monaco-editor .native-edit-context').focus()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.type('c: 3\n')
  await page.waitForTimeout(1200)
  expect(await readFile(join(root, 'site.yml'), 'utf8')).toBe('b: 2\na: 1\n')
})
