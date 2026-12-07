import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { expect, openProject, test } from './fixtures'

const fixture = resolve(import.meta.dirname, '../fixtures/projekt-praezedenz')
const hasInventory = (() => {
  try {
    execFileSync('ansible-inventory', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

test.skip(!hasInventory && !process.env['CI'], 'ansible-inventory is not installed')

test('two servers are compared: what differs, what only one has, and where each value is defined', async ({
  window: page,
}) => {
  await openProject(page, fixture)
  await page.getByRole('button', { name: 'Variablen' }).click()
  await page.getByTestId('variables-host').selectOption('web-1')
  await page.getByTestId('variables-tab-compare').click()
  await expect(page.getByTestId('compare-left')).toHaveText('web-1')
  await page.getByTestId('compare-right').selectOption('web-2')

  // A variable both have, with other values; each side says where its value is defined.
  const shared = page.getByTestId('compare-row-variables-shared')
  await expect(shared).toHaveAttribute('data-status', 'different')
  await expect(shared).toContainText('playbook host_vars/web-1')
  await expect(shared).toContainText('host_vars/web-1.yml:2')
  await expect(shared).toContainText('inventory group_vars/web')
  await expect(shared).toContainText('inventory/group_vars/web.yml:1')

  // A variable only web-1 has.
  await expect(page.getByTestId('compare-row-variables-host_file_var')).toHaveAttribute(
    'data-status',
    'only-left',
  )
  await expect(page.getByTestId('compare-summary')).toContainText('verschieden')

  // The same value on both sides is left out until the filter is switched off.
  await expect(page.getByTestId('compare-row-variables-from_file_all')).toHaveCount(0)
  await page.getByTestId('compare-only-differences').uncheck()
  await expect(page.getByTestId('compare-row-variables-from_file_all')).toHaveAttribute(
    'data-status',
    'same',
  )

  // A word narrows the list.
  await page.getByTestId('compare-search').fill('host_file')
  await expect(page.getByTestId('compare-table').locator('tbody tr')).toHaveCount(1)
})
