import { execFileSync } from 'node:child_process'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

const hasInventory = (() => {
  try {
    execFileSync('ansible-inventory', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

test.skip(!hasInventory && !process.env['CI'], 'ansible-inventory is not installed')

const lines = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => `v${from + i}: ${from + i}`).join('\n')

test('the graph shows where the values of a host come from, also with 300 variables', async ({
  window: page,
}) => {
  const root = await repoWith({
    'inventory/hosts.yml': 'all:\n  children:\n    web:\n      hosts:\n        h1:\n',
    'inventory/group_vars/all.yml': `${lines(0, 300)}\n`,
    'inventory/group_vars/web.yml': `${lines(0, 120)}\n`,
    'inventory/host_vars/h1.yml': `${lines(0, 60)}\n`,
  })
  await openProject(page, root)
  await page.getByRole('button', { name: 'Variablen' }).click()
  await page.getByTestId('variables-host').selectOption('h1')
  await expect(page.getByTestId('variable-v0')).toBeVisible()

  // 300 variables: one line per place, drawn within a few seconds.
  const started = Date.now()
  await page.getByTestId('variables-tab-graph').click()
  await expect(page.getByTestId('graph-source')).toHaveCount(3, { timeout: 10_000 })
  await expect(page.getByTestId('graph-host')).toBeVisible()
  console.log(`graph with 300 variables visible after ${Date.now() - started} ms`)
  expect(Date.now() - started).toBeLessThan(8_000)
  await expect(page.getByTestId('graph-mode')).toHaveAttribute('data-detailed', 'false')
  // The strongest place (the host's own file) gives 60 values.
  await expect(
    page.getByTestId('graph-source').filter({ hasText: 'host_vars/h1.yml' }),
  ).toContainText('60')

  // Narrowed down to a few variables: one node per variable.
  await page.getByTestId('variables-search').fill('v29')
  await expect(page.getByTestId('graph-mode')).toHaveAttribute('data-detailed', 'true')
  await expect(page.getByTestId('graph-variable')).toHaveCount(11)
  await expect(page.locator('.react-flow__edge.playwerk-edge-covered').first()).toBeAttached()

  // A click on a variable leads to it in the list; a click on a place opens its file.
  await page.getByTestId('graph-variable').filter({ hasText: /^v29$/ }).click()
  await expect(page.getByTestId('variables-tab-variables')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('definition').first()).toBeVisible()
  await page.getByTestId('variables-tab-graph').click()
  await page.getByTestId('graph-source').filter({ hasText: 'group_vars/all.yml' }).first().click()
  await expect(page.getByTestId('tab-inventory/group_vars/all.yml')).toBeVisible()
})
