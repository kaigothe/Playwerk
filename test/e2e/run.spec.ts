import { execFileSync } from 'node:child_process'
import { cp, readFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, openProject, test } from './fixtures'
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

test.skip(!has('ansible-playbook') && !process.env['CI'], 'ansible is not installed')

test('a check shows the diff and changes nothing; the same run can then be started for real', async ({
  window: page,
}) => {
  test.setTimeout(180_000)
  const root = await tempDir('run')
  await cp(fixture, root, { recursive: true })
  const target = join(root, 'target.txt')
  await openProject(page, root)
  await page.getByTestId('nav-run').click()

  await page.getByTestId('run-playbook').selectOption('playbooks/events.yml')
  await page.getByTestId('run-extra').fill(`playwerk_target=${target}`)
  await page.getByTestId('run-start').click()

  // The live view fills while Ansible works; at the end the summary is there.
  await expect(page.getByTestId('run-status')).toHaveAttribute('data-outcome', 'success', {
    timeout: 120_000,
  })
  await expect(page.getByTestId('run-task').filter({ hasText: 'Write a file' })).toBeVisible()
  // The matrix shows the same task against the server, and counts what a check would change.
  await expect(page.getByTestId('run-matrix')).toContainText('Write a file')
  await expect(page.getByTestId('matrix-count-changed')).toContainText('würde ändern 1')
  const write = page
    .getByTestId('run-task')
    .filter({ hasText: 'Write a file' })
    .getByTestId('run-host')
  await expect(write).toHaveAttribute('data-status', 'changed')
  await write.locator('summary').click()
  await expect(page.getByTestId('run-diff').getByText('+hello from playwerk')).toBeVisible()
  await expect(page.getByTestId('summary-localhost')).toBeVisible()
  await expect(page.getByTestId('summary-localhost').locator('[data-col="changed"]')).toHaveText(
    '1',
  )
  // A check changes nothing.
  await expect(stat(target)).rejects.toThrow()

  // Now for real, after the question.
  page.once('dialog', (dialog) => void dialog.accept())
  await page.getByTestId('run-for-real').click()
  // The real run starts after the hosts it would touch have been looked up; until then the
  // finished check is still on screen, so wait for it to go before looking at the outcome.
  await expect(page.getByTestId('run-for-real')).toHaveCount(0, { timeout: 60_000 })
  await expect(page.getByTestId('run-status')).toHaveAttribute('data-outcome', 'success', {
    timeout: 120_000,
  })
  await expect(page.getByTestId('run-for-real')).toHaveCount(0) // that was a real run
  expect(await readFile(target, 'utf8')).toBe('hello from playwerk\n')

  // The raw log has the same run.
  await page.getByTestId('run-toggle-log').click()
  await expect(page.getByTestId('run-log')).toContainText('TASK [Write a file]')
  await expect(page.getByTestId('run-log')).toContainText('PLAY RECAP')
})

test('a running playbook can be cancelled, after a question', async ({ window: page }) => {
  test.setTimeout(120_000)
  await openProject(page, fixture)
  await page.getByTestId('nav-run').click()
  await page.getByTestId('run-playbook').selectOption('playbooks/langsam.yml')
  // A check would skip the command: this one has to run for real.
  await page.getByTestId('run-mode-run').check()
  page.once('dialog', (dialog) => void dialog.accept())
  await page.getByTestId('run-start').click()
  await expect(page.getByTestId('run-task').filter({ hasText: 'Wait a long time' })).toBeVisible({
    timeout: 90_000,
  })

  page.once('dialog', (dialog) => void dialog.accept())
  await page.getByTestId('run-cancel').click()
  await expect(page.getByTestId('run-status')).toHaveAttribute('data-outcome', 'aborted', {
    timeout: 30_000,
  })
})
