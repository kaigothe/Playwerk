import { execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { tempDir } from './git'

const fixture = resolve(import.meta.dirname, '../fixtures/projekt-basis')
const hasInventory = (() => {
  try {
    execFileSync('ansible-inventory', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

test.skip(!hasInventory && !process.env['CI'], 'ansible-inventory is not installed')

test('a host made with the form shows up in its group, and only its lines are added to the file', async ({
  window: page,
}) => {
  const password = (await readFile(join(fixture, '.vault-pass-test'), 'utf8')).trim()
  const root = await tempDir('inv-edit')
  await cp(fixture, root, { recursive: true })
  const before = await readFile(join(root, 'inventory/hosts.yml'), 'utf8')

  await openProject(page, root)
  await page.getByRole('button', { name: 'Inventar' }).click()
  await page.getByTestId('inventory-unlock').click()
  await page.getByTestId('vault-password').fill(password)
  // Without a keychain (Linux CI) there is nothing to remember in, and no option.
  if ((await page.getByTestId('vault-remember').count()) > 0) {
    await page.getByTestId('vault-remember').uncheck()
  }
  await page.getByTestId('vault-submit').click()
  await expect(page.getByTestId('inv-group-dev')).toBeVisible()

  await page.getByTestId('host-add').click()
  await page.getByTestId('host-name').fill('dev-app-01')
  await page.getByTestId('host-host').fill('10.0.0.9')
  await page.getByTestId('host-group-dev').check()
  await page.getByTestId('host-submit').click()

  // The change is shown first; nothing is written yet.
  const diff = page.getByTestId('diff-inventory/hosts.yml')
  await expect(diff.locator('[data-kind="add"]')).toHaveCount(2)
  await expect(diff.locator('[data-kind="del"]')).toHaveCount(0)
  expect(await readFile(join(root, 'inventory/hosts.yml'), 'utf8')).toBe(before)

  await page.getByTestId('review-confirm').click()
  await expect(page.getByTestId('inventory-review')).toHaveCount(0)
  await expect(page.getByTestId('inv-host-dev-dev-app-01')).toBeVisible()
  await page.getByTestId('inv-host-dev-dev-app-01').click()
  await expect(page.getByTestId('inventory-connection')).toContainText('10.0.0.9')

  const after = await readFile(join(root, 'inventory/hosts.yml'), 'utf8')
  expect(after).toContain('dev-app-01:')
  expect(after).toContain('ansible_host: 10.0.0.9')
  expect(after).toContain('# Test inventory')

  // And it can be taken out again.
  await page.getByTestId('host-remove').click()
  await page.getByTestId('review-confirm').click()
  await expect(page.getByTestId('inv-host-dev-dev-app-01')).toHaveCount(0)
  expect(await readFile(join(root, 'inventory/hosts.yml'), 'utf8')).toBe(before)
})

test('an INI inventory is only read until it is converted, and the conversion is a separate step', async ({
  window: page,
}) => {
  const password = (await readFile(join(fixture, '.vault-pass-test'), 'utf8')).trim()
  const root = await tempDir('inv-convert')
  await cp(fixture, root, { recursive: true })
  // The project prefers its INI inventory.
  await mkdir(join(root, '.playwerk'))
  await writeFile(
    join(root, '.playwerk/project.json'),
    JSON.stringify({ version: 1, inventory: 'inventory/hosts.ini', vaultIds: [] }),
  )
  await openProject(page, root)
  await page.getByRole('button', { name: 'Inventar' }).click()
  await page.getByTestId('inventory-unlock').click()
  await page.getByTestId('vault-password').fill(password)
  // Without a keychain (Linux CI) there is nothing to remember in, and no option.
  if ((await page.getByTestId('vault-remember').count()) > 0) {
    await page.getByTestId('vault-remember').uncheck()
  }
  await page.getByTestId('vault-submit').click()
  await expect(page.getByTestId('inv-group-dev')).toBeVisible()
  await expect(page.getByTestId('inventory-source')).toHaveValue('inventory/hosts.ini')
  await expect(page.getByTestId('inventory-readonly')).toBeVisible()
  await expect(page.getByTestId('host-add')).toHaveCount(0)

  page.once('dialog', (dialog) => void dialog.accept())
  await page.getByTestId('inventory-convert').click()
  await expect(page.getByTestId('inventory-converted')).toContainText('inventory/hosts-2.yml')
  expect(await readFile(join(root, 'inventory/hosts-2.yml'), 'utf8')).toContain('dev-web-01')
  expect(await readFile(join(root, 'inventory/hosts.ini'), 'utf8')).toContain('[dev]')
})
