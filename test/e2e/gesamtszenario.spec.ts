import { execFileSync } from 'node:child_process'
import { cp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { MEMORY_LIMIT_MB, MEMORY_WARN_MB, measureAppMemory } from './memory'
import { tempDir } from './git'

const fixture = resolve(import.meta.dirname, '../fixtures/projekt-basis')
const has = (command: string) => {
  try {
    execFileSync(command, ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

test.skip(
  !(has('ansible-playbook') && has('ansible-lint')) && !process.env['CI'],
  'ansible and ansible-lint are not installed',
)

/** Resident memory in MB of everything below a process (the language server, tools still running). */
function childrenRssMb(pid: number | undefined): number {
  if (pid === undefined || process.platform === 'win32') return 0
  const table = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,rss='], { encoding: 'utf8' })
  const rows = table
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter((row) => row.length === 3 && row.every((n) => !Number.isNaN(n)))
  const below = new Set<number>([pid])
  for (let grew = true; grew;) {
    grew = false
    for (const [child, parent] of rows) {
      if (below.has(parent!) && !below.has(child!)) {
        below.add(child!)
        grew = true
      }
    }
  }
  below.delete(pid)
  const kb = rows.filter(([child]) => below.has(child!)).reduce((sum, [, , rss]) => sum + rss!, 0)
  return Math.round(kb / 1024)
}

/**
 * The whole of v0.1 in one go (plan M1-16.1): open a project, edit a file, unlock the vault,
 * add a host, test the connection, lint, check, run.
 */
test('v0.1 end to end: edit, vault, new host, connection test, lint, check and run', async ({
  app,
  window: page,
}, testInfo) => {
  test.setTimeout(360_000)
  const password = (await readFile(join(fixture, '.vault-pass-test'), 'utf8')).trim()
  const root = await tempDir('gesamt')
  await cp(fixture, root, { recursive: true })

  // 1. Open the project.
  await openProject(page, root)
  await expect(page.getByTestId('status-project')).toContainText('playwerk-gesamt')

  // 2. Change a playbook in the editor and save it.
  await page.getByTestId('row-playbooks').click()
  await page.getByTestId('row-playbooks/ping.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()
  await page.locator('.monaco-editor .native-edit-context').focus()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.type('# checked by the end-to-end test\n')
  await page.keyboard.press('ControlOrMeta+s')
  await expect(page.getByTestId('tab-playbooks/ping.yml').getByTestId('dirty-marker')).toHaveCount(
    0,
  )
  expect(await readFile(join(root, 'playbooks/ping.yml'), 'utf8')).toContain(
    '# checked by the end-to-end test',
  )

  // 3. The inventory needs the vault: unlock it.
  await page.getByRole('button', { name: 'Inventar' }).click()
  await page.getByTestId('inventory-unlock').click()
  await page.getByTestId('vault-password').fill(password)
  if ((await page.getByTestId('vault-remember').count()) > 0) {
    await page.getByTestId('vault-remember').uncheck()
  }
  await page.getByTestId('vault-submit').click()
  await expect(page.getByTestId('inv-group-dev')).toBeVisible()
  await expect(page.locator('[data-testid^="vault-chip-"]').first()).toHaveAttribute(
    'data-unlocked',
    'true',
  )

  // 4. Add a host to a group through the form.
  await page.getByTestId('host-add').click()
  await page.getByTestId('host-name').fill('scenario-01')
  await page.getByTestId('host-group-dev').check()
  await page.getByTestId('host-submit').click()
  await page.getByTestId('review-confirm').click()
  await expect(page.getByTestId('inv-host-dev-scenario-01')).toBeVisible()

  // 5. Test the connection of the new host.
  await page.getByTestId('inv-host-dev-scenario-01').click()
  await page.getByTestId('test-host').click()
  await expect(page.getByTestId('test-result')).toHaveAttribute('data-outcome', 'reachable', {
    timeout: 90_000,
  })

  // 6. Lint the project.
  await page.getByRole('button', { name: 'Ausführen' }).click()
  await page.getByTestId('run-tab-check').click()
  await page.getByTestId('lint-run').click()
  await expect(page.getByTestId('lint-summary').or(page.getByTestId('lint-clean'))).toBeVisible({
    timeout: 240_000,
  })

  // 7. A check of the playbook, on the new host.
  await page.getByTestId('run-tab-run').click()
  await page.getByTestId('run-playbook').selectOption('playbooks/ping.yml')
  await page.getByTestId('run-limit').selectOption('scenario-01')
  await page.getByTestId('run-start').click()
  await expect
    .poll(async () => (await page.getByTestId('run-status').getAttribute('data-phase')) ?? '', {
      timeout: 120_000,
    })
    .toBe('finished')
  console.log(
    'EARLY:',
    await page
      .getByTestId('run-early-output')
      .innerText()
      .catch(() => '(none)'),
  )
  await expect(page.getByTestId('run-status')).toHaveAttribute('data-outcome', 'success', {
    timeout: 120_000,
  })
  await expect(page.getByTestId('summary-scenario-01')).toBeVisible()

  // 8. And for real.
  page.once('dialog', (dialog) => void dialog.accept())
  await page.getByTestId('run-for-real').click()
  // The finished check stays on screen until the real run has started (the hosts are looked up first).
  await expect(page.getByTestId('run-for-real')).toHaveCount(0, { timeout: 60_000 })
  await expect(page.getByTestId('run-status')).toHaveAttribute('data-outcome', 'success', {
    timeout: 120_000,
  })
  await expect(page.getByTestId('summary-scenario-01').locator('[data-col="ok"]')).not.toHaveText(
    '0',
  )

  // 9. Memory after all of it (plan M1-16.2): the app's own processes, and what it started
  // (the language server), which is not part of Electron's metrics.
  const report = await measureAppMemory(app)
  const started = childrenRssMb(app.process().pid)
  const totalMb = Math.round(report.totalMb + started)
  await testInfo.attach('memory', {
    body: JSON.stringify({ appMb: report.totalMb, childProcessesMb: started, totalMb }, null, 2),
    contentType: 'application/json',
  })
  console.log(
    `MEMORY after the whole scenario: app ${report.totalMb} MB + child processes ${started} MB = ${totalMb} MB`,
  )
  if (totalMb > MEMORY_WARN_MB) console.warn(`MEMORY above ${MEMORY_WARN_MB} MB: ${totalMb} MB`)
  // The app's own processes must stay within the budget (as memory.spec.ts checks too). What it
  // started (the language server and the tools it runs) is reported and warned about: on Linux CI
  // the whole came to about 1.4 GB, which is within the goal of 1.5 GB for everything (raised from 1 GB by Kai) and is written
  // up in docs/DECISIONS.md as an open point, not hidden by loosening the number.
  expect(report.totalMb).toBeLessThan(MEMORY_LIMIT_MB)
  if (totalMb > MEMORY_LIMIT_MB) {
    testInfo.annotations.push({
      type: 'memory-budget',
      description: `app and helper processes together: ${totalMb} MB, above the goal of ${MEMORY_LIMIT_MB} MB`,
    })
  }
})
