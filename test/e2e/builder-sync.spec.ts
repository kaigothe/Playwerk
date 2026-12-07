import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

const PLAYBOOK = `- name: Web
  hosts: all
  tasks:
    - name: First
      ansible.builtin.ping:

    - name: Second
      ansible.builtin.ping:

    - name: Third
      ansible.builtin.ping:
`

async function open(page: Parameters<Parameters<typeof test>[2]>[0]['window']) {
  // A small window, like the one of the CI runners.
  await page.setViewportSize({ width: 1000, height: 650 })
  const root = await repoWith({ 'site.yml': PLAYBOOK })
  await openProject(page, root)
  await page.getByTestId('row-site.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()
  await page.getByTestId('view-split').click()
  await expect(page.getByTestId('builder')).toBeVisible()
  await expect(page.locator('.monaco-editor')).toBeVisible()
  return root
}

const titles = (page: Parameters<Parameters<typeof test>[2]>[0]['window']) =>
  page.locator('[data-section="tasks"] [data-testid="block-row"] [data-testid="block-title"]')

test('the editor and the builder show one document: a move shows in the text and undo in the editor takes it back', async ({
  window: page,
}) => {
  await open(page)
  await expect(titles(page)).toHaveText(['First', 'Second', 'Third'])
  const view = page.locator('.monaco-editor .view-lines')

  // Move "Third" to the top with the keyboard: the text has the new order.
  const third = page.getByTestId('block-row').filter({ hasText: 'Third' })
  await third.focus()
  await page.keyboard.press('Alt+ArrowUp')
  await expect(titles(page)).toHaveText(['First', 'Third', 'Second'])
  await page.keyboard.press('Alt+ArrowUp')
  await expect(titles(page)).toHaveText(['Third', 'First', 'Second'])
  await expect(view).toContainText(/name:\sThird.*name:\sFirst.*name:\sSecond/)

  // Undo in the editor takes the moves back, and the builder follows.
  await page.locator('.monaco-editor .view-line', { hasText: 'hosts: all' }).click()
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(view).toContainText(/name:\sFirst.*name:\sSecond.*name:\sThird/)
  await expect(titles(page)).toHaveText(['First', 'Second', 'Third'])
  // Redo brings the move back.
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect(titles(page)).toHaveText(['Third', 'First', 'Second'])
})

test('a comment written in the editor moves with its block when the block is moved in the builder', async ({
  window: page,
}) => {
  const root = await open(page)
  // A comment line right above "Second".
  await page.locator('.monaco-editor .view-line', { hasText: 'name: Second' }).click()
  await page.keyboard.press('Home')
  await page.keyboard.type('# keep me with Second')
  await page.keyboard.press('Enter')
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('# keep me with Second')

  // Move "Second" to the end in the builder.
  const second = page.getByTestId('block-row').filter({ hasText: 'Second' })
  await second.focus()
  await page.keyboard.press('Alt+ArrowDown')
  await expect(titles(page)).toHaveText(['First', 'Third', 'Second'])
  await page.keyboard.press('ControlOrMeta+s')
  await expect
    .poll(async () => {
      const text = await readFile(join(root, 'site.yml'), 'utf8')
      return text.indexOf('# keep me with Second') > text.indexOf('name: Third')
    })
    .toBe(true)
  const text = await readFile(join(root, 'site.yml'), 'utf8')
  // The comment stands right above "Second", not above "Third".
  expect(text).toMatch(/# keep me with Second\n\s+- name: Second/)
})

test('a click on a block marks its lines in the editor, and the cursor in the editor selects the block', async ({
  window: page,
}) => {
  await open(page)
  const rows = page.getByTestId('block-row')

  // Builder → editor: the lines of the block are selected.
  await rows.filter({ hasText: 'Second' }).click()
  await expect(page.locator('.monaco-editor .selected-text').first()).toBeVisible()
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('name: Second')

  // Editor → builder: the cursor in "Third" selects that block.
  await page.locator('.monaco-editor .view-line', { hasText: 'name: Third' }).click()
  await expect(rows.filter({ hasText: 'Third' })).toHaveAttribute('aria-selected', 'true')
  await expect(rows.filter({ hasText: 'Second' })).toHaveAttribute('aria-selected', 'false')
  // The cursor in the play's own line selects the play.
  await page.locator('.monaco-editor .view-line', { hasText: 'hosts: all' }).click()
  await expect(rows.filter({ hasText: 'Web' }).first()).toHaveAttribute('aria-selected', 'true')
})

test('while the text is no valid YAML the builder shows the last good state and says so; it works again once the text is fixed', async ({
  window: page,
}) => {
  await open(page)
  const view = page.locator('.monaco-editor .view-lines')
  await expect(titles(page)).toHaveText(['First', 'Second', 'Third'])

  // Break the text: an unclosed bracket in the first task.
  await page.locator('.monaco-editor .view-line', { hasText: 'name: First' }).click()
  await page.keyboard.press('End')
  await page.keyboard.type(' : x')
  await expect(page.getByTestId('builder-invalid')).toBeVisible()
  // The last good blocks are still there.
  await expect(titles(page)).toHaveText(['First', 'Second', 'Third'])
  // A change in the builder is refused with the reason, the text stays as it is.
  await page.getByTestId('block-row').filter({ hasText: 'Third' }).focus()
  await page.keyboard.press('Alt+ArrowUp')
  await expect(page.getByTestId('builder-message')).toBeVisible()
  await expect(view).toContainText(/name:\sFirst\s:\sx/)

  // Fixed: the builder reads it again.
  await page.locator('.monaco-editor .view-line', { hasText: 'name: First' }).click()
  await page.keyboard.press('End')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace')
  await expect(page.getByTestId('builder-invalid')).toHaveCount(0)
  await expect(titles(page)).toHaveText(['First', 'Second', 'Third'])
})
