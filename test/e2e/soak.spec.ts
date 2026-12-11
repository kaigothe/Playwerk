import { execFileSync } from 'node:child_process'
import { appendFileSync, writeFileSync } from 'node:fs'
import { expect, openProject, test } from './fixtures'
import { bigProject } from './big-project'
import { measureAppMemory, processTreeRssMb } from './memory'

/*
 * M5-09.4: memory over a long use. Not part of the normal runs: it needs PLAYWERK_SOAK_MINUTES (for
 * example 60) and takes that long. The app is used in a loop (areas, hosts, files, the library)
 * with a large project; once a minute the memory of all its processes is noted in the CSV file
 * named by PLAYWERK_SOAK_CSV. At the end the first and the last ten minutes after a warm-up are
 * compared: a growth of more than 250 MB is a leak.
 */

const minutes = Number(process.env['PLAYWERK_SOAK_MINUTES'] ?? 0)
test.describe.configure({ retries: 0 })
test.skip(minutes <= 0, 'set PLAYWERK_SOAK_MINUTES to run the long-use measurement')

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length)

test('memory stays flat over a long use of a large project', async ({ app, window: page }) => {
  test.setTimeout((minutes + 10) * 60_000)
  const csv = process.env['PLAYWERK_SOAK_CSV']
  if (csv) writeFileSync(csv, 'minute,tree_rss_mb,app_working_set_mb\n')
  const pid = app.process().pid!
  const root = await bigProject({ groups: 8, hostsPerGroup: 25, extraFiles: 300 })
  await openProject(page, root)

  const samples: { minute: number; tree: number; app: number }[] = []
  const started = Date.now()
  let noted = -1
  let round = 0
  while (Date.now() - started < minutes * 60_000) {
    round++
    const host = `g${round % 8}-host-${round % 25}`
    await page.getByTestId('nav-inventory').click()
    await expect(page.getByTestId('inv-group-group0')).toBeVisible({ timeout: 120_000 })
    await page.getByTestId('nav-variables').click()
    await page.getByTestId('variables-tab-variables').click()
    // The list of hosts fills when the model is read; a host is chosen once it is there.
    await expect(
      page.getByTestId('variables-host').locator(`option[value="${host}"]`),
    ).toBeAttached({
      timeout: 120_000,
    })
    await page.getByTestId('variables-host').selectOption(host)
    await expect(page.getByTestId(`variable-${host.replace(/-/g, '_')}_var_1`)).toBeVisible({
      timeout: 60_000,
    })
    await page.getByTestId('variables-tab-library').click()
    await expect(page.getByTestId('library-count')).toBeVisible({ timeout: 60_000 })
    await page.getByTestId('variables-tab-cleanup').click()
    await page.getByTestId('nav-project').click()
    await page.getByTestId('nav-run').click()
    await page.getByTestId('nav-git').click()
    await page.getByTestId('nav-settings').click()
    // Wait a little: this is use by a person, not a stress test.
    await page.waitForTimeout(8_000)

    const minute = Math.floor((Date.now() - started) / 60_000)
    if (minute !== noted) {
      noted = minute
      const tree = processTreeRssMb(
        pid,
        execFileSync('ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' }),
      )
      const memory = await measureAppMemory(app)
      samples.push({ minute, tree, app: memory.totalMb })
      if (csv) appendFileSync(csv, `${minute},${tree},${memory.totalMb}\n`)
      console.log(`SOAK minute ${minute}: tree ${tree} MB, app ${memory.totalMb} MB`)
    }
  }

  const warmUp = 5
  const early = samples.filter((s) => s.minute >= warmUp && s.minute < warmUp + 10)
  const late = samples.filter((s) => s.minute >= minutes - 10)
  if (early.length >= 5 && late.length >= 5) {
    const growth = mean(late.map((s) => s.tree)) - mean(early.map((s) => s.tree))
    console.log(`SOAK growth of the process tree: ${Math.round(growth)} MB`)
    expect(growth).toBeLessThan(250)
  }
})
