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

test('with "only save when there are no errors" a file with an error stays unsaved until the error is fixed', async ({
  window: page,
}) => {
  test.setTimeout(120_000)
  const root = await repoWith({ 'site.yml': 'a: 1\n' })
  await openProject(page, root)

  await page.getByTestId('nav-settings').click()
  await page.getByTestId('settings-category-editor').click()
  await page.getByTestId('settings-autosave').selectOption('afterDelay')
  await page.getByTestId('settings-autosave-delay').fill('500')
  await expect(page.getByTestId('settings-autosave-delay')).toHaveValue('500')
  await page.getByTestId('settings-autosave-no-errors').click()
  await expect(page.getByTestId('settings-autosave-no-errors')).toBeChecked()

  await page.getByTestId('nav-editor').click()
  await page.getByTestId('row-site.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()
  await expect(page.getByTestId('lsp-status')).toHaveAttribute('data-state', 'ready', {
    timeout: 60_000,
  })

  // "a: b: c" is not valid YAML: the language server reports an error, and nothing is written.
  await page.locator('.monaco-editor .native-edit-context').focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('a: b: c\n')
  await expect(page.locator('.monaco-editor .squiggly-error').first()).toBeVisible({
    timeout: 30_000,
  })
  await page.waitForTimeout(1500)
  expect(await readFile(join(root, 'site.yml'), 'utf8')).toBe('a: 1\n')
  await expect(page.getByTestId('tab-site.yml').getByTestId('dirty-marker')).toBeVisible()

  // Fixed: it is saved after the next pause.
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('a: b\n')
  await expect
    .poll(async () => readFile(join(root, 'site.yml'), 'utf8'), { timeout: 20_000 })
    .toBe('a: b\n')
})
