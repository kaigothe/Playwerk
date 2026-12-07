import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

test('Ctrl/Cmd+K opens the command palette: an area, a file and a command are found with a few letters', async ({
  window: page,
}) => {
  const root = await repoWith({
    'site.yml': '- hosts: all\n  tasks: []\n',
    'roles/web/tasks/main.yml': '---\n',
  })
  await openProject(page, root)
  const input = page.getByTestId('palette-input')

  // "Inventar" + Enter opens the inventory.
  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByTestId('command-palette')).toBeVisible()
  await expect(input).toBeFocused()
  await input.fill('Inventar')
  await expect(page.getByTestId('palette-item-cmd:go-inventory')).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('command-palette')).toBeHidden()
  await expect(page.getByTestId('nav-inventory')).toHaveAttribute('aria-current', 'page')

  // A file by part of its path, opened in the editor.
  await page.keyboard.press('ControlOrMeta+k')
  await input.fill('web main')
  await page.getByTestId('palette-item-file:roles/web/tasks/main.yml').click()
  await expect(page.getByTestId('tab-roles/web/tasks/main.yml')).toBeVisible()
  await expect(page.getByTestId('nav-editor')).toHaveAttribute('aria-current', 'page')

  // The palette also works while the editor has the focus (Monaco uses Cmd+K itself), and the
  // entry used last stands on top the next time.
  await page.locator('.monaco-editor .native-edit-context').focus()
  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByTestId('command-palette')).toBeVisible()
  await expect(page.getByTestId('palette-list').getByRole('option').first()).toHaveAttribute(
    'data-testid',
    'palette-item-file:roles/web/tasks/main.yml',
  )
  await expect(page.getByText('Zuletzt verwendet')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('command-palette')).toBeHidden()

  // The same shortcut closes it.
  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByTestId('command-palette')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByTestId('command-palette')).toBeHidden()
})
