import { execFileSync } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, launchApp, openProject, test } from './fixtures'
import { bigProject } from './big-project'
import { MEMORY_LIMIT_MB, measureAppMemory } from './memory'

/*
 * M5-09.4: how fast the app starts and how it copes with a large project. The numbers are printed
 * and kept as annotations; the assertions are generous limits that catch a disaster, not a target:
 * the target (start under 3 s on an office laptop) is judged from the printed numbers on such a
 * machine, see docs/DECISIONS.md.
 */

const hasInventory = (() => {
  try {
    execFileSync('ansible-inventory', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!

// Playwright requires the destructuring pattern for the first argument.
// eslint-disable-next-line no-empty-pattern
test('start: from the launch of the program to the usable window', async ({}, testInfo) => {
  test.setTimeout(180_000)
  const times: number[] = []
  for (let run = 0; run < 3; run++) {
    const userData = await mkdtemp(join(tmpdir(), 'pw-start-'))
    const started = Date.now()
    const app = await launchApp(userData)
    const page = await app.firstWindow()
    await expect(page.getByTestId('nav-run')).toBeVisible({ timeout: 30_000 })
    times.push(Date.now() - started)
    await app.close()
  }
  const best = Math.min(...times)
  const text = `start to usable window: ${times.map((t) => `${t} ms`).join(', ')} (median ${median(times)} ms)`
  console.log(`PERF ${text}`)
  testInfo.annotations.push({ type: 'performance', description: text })
  expect(best).toBeLessThan(15_000)
})

test.describe('a large project: 200 hosts and 2000 files', () => {
  test.skip(!hasInventory && !process.env['CI'], 'ansible-inventory is not installed')

  test('opens, shows the inventory, the variables of a host and the library', async ({
    app,
    window: page,
  }, testInfo) => {
    test.setTimeout(300_000)
    // 8 groups of 25 hosts; about 2000 YAML files with the host and group files and the roles.
    const root = await bigProject({ groups: 8, hostsPerGroup: 25, extraFiles: 1650 })
    const step = async (name: string, action: () => Promise<void>): Promise<string> => {
      const started = Date.now()
      await action()
      return `${name} ${Date.now() - started} ms`
    }
    const results: string[] = []
    results.push(await step('open project', () => openProject(page, root)))
    results.push(
      await step('inventory', async () => {
        await page.getByTestId('nav-inventory').click()
        await expect(page.getByTestId('inv-group-group0')).toBeVisible({ timeout: 120_000 })
      }),
    )
    results.push(
      await step('variables of a host', async () => {
        await page.getByTestId('nav-variables').click()
        await page.getByTestId('variables-host').selectOption('g3-host-7')
        await expect(page.getByTestId('variable-g3_host_7_var_1')).toBeVisible({ timeout: 60_000 })
      }),
    )
    results.push(
      await step('library', async () => {
        await page.getByTestId('variables-tab-library').click()
        await expect(page.getByTestId('library-count')).toBeVisible({ timeout: 60_000 })
      }),
    )
    const memory = await measureAppMemory(app)
    const text = `${results.join(' · ')} · app ${memory.totalMb} MB`
    console.log(`PERF large project: ${text}`)
    testInfo.annotations.push({ type: 'performance', description: text })
    expect(memory.totalMb).toBeLessThan(MEMORY_LIMIT_MB)
  })
})
