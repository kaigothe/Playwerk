import { execFileSync } from 'node:child_process'
import { expect, openProject, test } from './fixtures'
import { bigProject } from './big-project'
import { MEMORY_LIMIT_MB, measureAppMemory } from './memory'

test.skip(
  (() => {
    try {
      execFileSync('ansible-inventory', ['--version'], { stdio: 'ignore' })
      return false
    } catch {
      return !process.env['CI']
    }
  })(),
  'ansible-inventory is not installed',
)

/**
 * Memory with a large project (plan M2-11.2): open it, load the inventory, look at the variables of
 * a host and at the library. The app's own processes stay within the budget.
 */
test('the app stays within the RAM budget with a project of 300 hosts', async ({
  app,
  window: page,
}, testInfo) => {
  test.setTimeout(240_000)
  const root = await bigProject()
  await openProject(page, root)
  await page.getByRole('button', { name: 'Inventar' }).click()
  await expect(page.getByTestId('inv-group-group0')).toBeVisible({ timeout: 120_000 })

  await page.getByRole('button', { name: 'Variablen' }).click()
  await page.getByTestId('variables-host').selectOption('g3-host-7')
  await expect(page.getByTestId('variable-g3_host_7_var_1')).toBeVisible({ timeout: 60_000 })
  await page.getByTestId('variables-tab-library').click()
  await expect(page.getByTestId('library-count')).toBeVisible({ timeout: 60_000 })

  const report = await measureAppMemory(app)
  testInfo.annotations.push({
    type: 'memory',
    description: `app with a project of 300 hosts: ${report.totalMb} MB`,
  })
  console.log(`MEMORY with 300 hosts: app ${report.totalMb} MB`)
  expect(report.totalMb).toBeLessThan(MEMORY_LIMIT_MB)
})
