import { execFileSync } from 'node:child_process'
import { cp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { git, tempDir } from './git'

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

test('every run is kept in the history: filtered, opened like the live view, and two compared', async ({
  window: page,
}) => {
  test.setTimeout(240_000)
  const root = await tempDir('history')
  await cp(fixture, root, { recursive: true })
  await git(root, 'init', '-q')
  await git(root, 'add', '-A')
  await git(root, 'commit', '-q', '-m', 'start')
  const commit = (await git(root, 'rev-parse', 'HEAD')).trim().slice(0, 7)
  await openProject(page, root)
  await page.getByTestId('nav-run').click()

  const start = async (target: string) => {
    await page.getByTestId('run-playbook').selectOption('playbooks/events.yml')
    await page.getByTestId('run-extra').fill(`playwerk_target=${target}`)
    await page.getByTestId('run-mode-run').check()
    page.once('dialog', (dialog) => void dialog.accept())
    await page.getByTestId('run-start').click()
    await expect(page.getByTestId('run-new')).toBeVisible({ timeout: 120_000 })
  }
  // A good run, then one whose target folder does not exist: the copy fails.
  await start(join(root, 'target.txt'))
  await expect(page.getByTestId('run-status')).toHaveAttribute('data-outcome', 'success')
  await page.getByTestId('run-new').click()
  await start(join(root, 'no-such-dir', 'x.txt'))
  await expect(page.getByTestId('run-status')).toHaveAttribute('data-outcome', 'failed')

  await page.getByTestId('run-tab-history').click()
  const rows = page.getByTestId('history-row')
  await expect(rows).toHaveCount(2)
  // Newest first, with the commit the project was at.
  await expect(rows.nth(0).getByTestId('history-outcome')).toHaveText('Fehler')
  await expect(rows.nth(1).getByTestId('history-outcome')).toHaveText('erfolgreich')
  await expect(rows.nth(1).getByTestId('history-commit')).toHaveText(commit)
  // The first run wrote a file into the project: the second one started with uncommitted changes.
  await expect(rows.nth(0).getByTestId('history-commit')).toHaveText(`${commit}*`)

  // Filters.
  await page.getByTestId('history-filter-outcome').selectOption('ok')
  await expect(rows).toHaveCount(1)
  await page.getByTestId('history-filter-outcome').selectOption('')
  await page.getByTestId('history-filter-host').selectOption('localhost')
  await expect(rows).toHaveCount(2)
  await page.getByTestId('history-filter-mode').selectOption('check')
  await expect(page.getByTestId('history-empty')).toBeVisible()
  await page.getByTestId('history-filter-mode').selectOption('')
  await expect(rows).toHaveCount(2)

  // A run opens like the live view; no secret is in it.
  await rows.nth(1).getByTestId('history-open').click()
  await expect(page.getByTestId('history-detail-commit')).toHaveText(commit)
  await expect(page.getByTestId('run-task').filter({ hasText: 'Write a file' })).toBeVisible()
  await expect(page.getByTestId('run-cancel')).toHaveCount(0)
  await expect(page.getByTestId('run-for-real')).toHaveCount(0)
  await page.getByTestId('run-toggle-log').click()
  await expect(page.getByTestId('run-log')).toContainText('PLAY RECAP')
  await expect(page.getByTestId('run-log')).not.toContainText('top-secret-value')
  await page.getByTestId('history-back').click()

  // Two runs side by side: the copy differs.
  await rows.nth(0).getByTestId('history-tick').check()
  await rows.nth(1).getByTestId('history-tick').check()
  await page.getByTestId('history-compare').click()
  const difference = page.getByTestId('history-difference').filter({ hasText: 'Write a file' })
  await expect(difference.locator('[data-side="a"]')).toHaveText('changed')
  await expect(difference.locator('[data-side="b"]')).toHaveText('failed')
  await page.getByTestId('history-back').click()

  // Delete one.
  await rows.nth(0).getByTestId('history-open').click()
  page.once('dialog', (dialog) => void dialog.accept())
  await page.getByTestId('history-remove').click()
  await expect(rows).toHaveCount(1)
})
