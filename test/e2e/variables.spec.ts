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

test('for a host, the winner of each variable and its source are shown, and a click jumps to the line', async ({
  window: page,
}) => {
  await openProject(page, fixture)
  await page.getByRole('button', { name: 'Variablen' }).click()
  await page.getByTestId('variables-host').selectOption('web-1')

  // web-1 is in web and app (same depth, alphabetical): web wins.
  const row = page.getByTestId('variable-winner_check')
  await expect(row.getByTestId('variable-value')).toHaveText('web')
  await expect(row.getByTestId('variable-source')).toHaveText('inventory/group_vars/web.yml:2')

  // `shared` is defined on many levels: the playbook's host_vars wins and covers the rest.
  const shared = page.getByTestId('variable-shared')
  await expect(shared.getByTestId('variable-value')).toHaveText('playbook host_vars/web-1')
  await expect(shared.getByTestId('variable-covered')).not.toHaveText('0')
  await shared.click()
  await expect(page.getByTestId('definition').first()).toHaveAttribute('data-winner', 'true')
  await expect(page.getByTestId('variable-reasons')).toContainText('beats')

  // A click on a definition opens the file at its line.
  await page.getByTestId('definition').first().getByTestId('variable-jump').click()
  await expect(page.getByTestId('tab-host_vars/web-1.yml')).toBeVisible()
  await expect(page.getByTestId('editor-position')).toHaveText(/^2:/)
})

test('filters narrow the list', async ({ window: page }) => {
  await openProject(page, fixture)
  await page.getByRole('button', { name: 'Variablen' }).click()
  await page.getByTestId('variables-host').selectOption('prio-1')
  await expect(page.getByTestId('variable-prio_check').getByTestId('variable-value')).toHaveText(
    'high',
  )
  await page.getByTestId('variables-search').fill('prio')
  await expect(page.getByTestId('variable-winner_check')).toHaveCount(0)
  await expect(page.getByTestId('variable-prio_check')).toBeVisible()
})
