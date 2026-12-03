import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, openProject, test } from './fixtures'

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

test('the test project shows dev, staging and prod with the right hosts', async ({
  window: page,
}) => {
  const password = (await readFile(join(fixture, '.vault-pass-test'), 'utf8')).trim()
  await openProject(page, fixture)
  await page.getByRole('button', { name: 'Inventar' }).click()

  // prod has an encrypted group_vars file: the inventory waits for the vault.
  await expect(page.getByTestId('inventory-vault-locked')).toBeVisible()
  await page.getByTestId('inventory-unlock').click()
  await page.getByTestId('vault-password').fill(password)
  // Without a keychain (Linux CI) there is nothing to remember in, and no option.
  if ((await page.getByTestId('vault-remember').count()) > 0) {
    await page.getByTestId('vault-remember').uncheck()
  }
  await page.getByTestId('vault-submit').click()

  await expect(page.getByTestId('inv-group-dev')).toBeVisible()
  await expect(page.getByTestId('inv-group-staging')).toBeVisible()
  await expect(page.getByTestId('inv-group-prod')).toBeVisible()
  for (const [group, host] of [
    ['dev', 'dev-web-01'],
    ['dev', 'dev-db-01'],
    ['staging', 'stage-web-01'],
    ['prod', 'prod-web-01'],
    ['prod', 'prod-db-01'],
  ]) {
    await expect(page.getByTestId(`inv-host-${group}-${host}`)).toBeVisible()
  }

  // A host: where Ansible connects, and that nothing encrypted is shown.
  await page.getByTestId('inv-host-prod-prod-db-01').click()
  await expect(page.getByTestId('inventory-connection')).toContainText('prod-db-01')
  await expect(page.getByTestId('var-encrypted')).toBeVisible()
  await expect(page.getByTestId('inventory-detail')).not.toContainText('ANSIBLE_VAULT')

  // Connection test: the test hosts connect locally, so all of them answer.
  await page.getByTestId('test-all').click()
  for (const [group, host] of [
    ['dev', 'dev-web-01'],
    ['prod', 'prod-db-01'],
  ]) {
    await expect(
      page.getByTestId(`inv-host-${group}-${host}`).getByTestId(`test-dot-${host}`),
    ).toHaveAttribute('data-outcome', 'reachable', { timeout: 60_000 })
  }
  await expect(page.getByTestId('test-all')).toBeVisible({ timeout: 60_000 })

  // Search.
  await page.getByTestId('inventory-search').fill('stage')
  await expect(page.getByTestId('inv-host-staging-stage-web-01')).toBeVisible()
  await expect(page.getByTestId('inv-group-prod')).toHaveCount(0)
})
