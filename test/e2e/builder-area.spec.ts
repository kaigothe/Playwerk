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

const SITE = '- name: Web\n  hosts: all\n  tasks:\n    - name: Ping\n      ansible.builtin.ping:\n'

test('the Baukasten area: a playbook as palette, flow, properties and live YAML, in step with the editor', async ({
  window: page,
}) => {
  test.setTimeout(240_000)
  const root = await repoWith({ 'site.yml': SITE, 'README.md': 'x\n', 'vars.yml': 'a: 1\n' })
  await openProject(page, root)
  await page.getByTestId('nav-builder').click()

  // Only playbooks can be chosen: the vars file is not one.
  await expect(page.getByTestId('builder-area')).toBeVisible()
  await expect(page.getByTestId('builder-area-file')).toHaveValue('site.yml')
  await expect(page.getByTestId('builder-area-file').locator('option')).toHaveCount(1)
  await expect(page.getByTestId('block-row').filter({ hasText: 'Ping' })).toHaveCount(1, {
    timeout: 60_000,
  })
  await expect(page.getByTestId('live-sync')).toHaveAttribute('data-state', 'synced')
  await expect(page.getByTestId('live-schema')).toBeVisible()

  // A module from the palette (left) lands in the flow (middle) and in the live YAML (below).
  await page
    .locator('[data-module="ansible.builtin.debug"]')
    .getByTestId('palette-add-task')
    .click()
  await expect(
    page.getByTestId('block-row').filter({ hasText: 'ansible.builtin.debug' }),
  ).toHaveCount(1, { timeout: 60_000 })
  // (The live pane is small and shows only the top of the file; the saved file is checked below.)
  // Its properties (right) are shown for the new, selected task.
  await expect(page.getByTestId('field-name').first()).toBeVisible()
  await expect(page.getByTestId('builder-area-dirty')).toBeVisible()

  // A change in the live YAML moves the blocks.
  // To the top of the file (Cmd+Up on macOS, Ctrl+Home elsewhere), so that its first line is drawn.
  await page.locator('.monaco-editor .view-lines').click()
  await page.keyboard.press('ControlOrMeta+ArrowUp')
  await page.keyboard.press('ControlOrMeta+Home')
  await page.locator('.monaco-editor .view-line').filter({ hasText: '- name: Web' }).first().click()
  await page.keyboard.press('End')
  await page.keyboard.type('2')
  await expect(page.getByTestId('block-row').filter({ hasText: 'Web2' })).toHaveCount(1, {
    timeout: 20_000,
  })

  // Saving writes the file; the editor shows the same text.
  await page.getByTestId('builder-area-save').click()
  await expect(page.getByTestId('builder-area-dirty')).toHaveCount(0)
  const onDisk = await readFile(join(root, 'site.yml'), 'utf8')
  expect(onDisk).toContain('ansible.builtin.debug')
  expect(onDisk).toContain('name: Web2')
  await page.getByTestId('nav-editor').click()
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('Web2')
})

test('the Baukasten area without a playbook offers to create one', async ({ window: page }) => {
  test.setTimeout(120_000)
  const root = await repoWith({ 'README.md': 'x\n' })
  await openProject(page, root)
  await page.getByTestId('nav-builder').click()
  await expect(page.getByTestId('builder-area-empty')).toBeVisible()
  await page.getByTestId('builder-area-create').click()
  await expect(page.getByTestId('builder-area')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('block-row').filter({ hasText: 'Neues Play' })).toHaveCount(1, {
    timeout: 60_000,
  })
  // The new playbook is saved at once.
  await expect.poll(() => readFile(join(root, 'playbook.yml'), 'utf8')).toContain('Neues Play')
})
