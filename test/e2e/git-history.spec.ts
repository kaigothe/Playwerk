import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, openProject, test } from './fixtures'
import { git, repoWith } from './git'

const run = promisify(execFile)

test('history: 300 commits load while scrolling, the filter finds one, a commit shows its files and diff, revert adds a commit', async ({
  window: page,
}) => {
  test.setTimeout(120_000)
  const root = await repoWith({ 'a.yml': 'one\n' })
  // The CI machine has no Git identity of its own; the revert makes a commit.
  await git(root, 'config', '--local', 'user.name', 'Test')
  await git(root, 'config', '--local', 'user.email', 'test@example.com')
  // 299 more commits in one go, from a stream, so the test does not spend minutes on process starts.
  const stream: string[] = []
  for (let i = 1; i <= 299; i++) {
    const body = `Änderung ${i}`
    stream.push(
      'commit refs/heads/main',
      `committer T <t@example.com> ${1_700_000_000 + i} +0000`,
      `data ${Buffer.byteLength(body)}`,
      body,
      ...(i === 1 ? ['from refs/heads/main^0'] : []),
      ...(i === 150 ? [`M 100644 inline a.yml`, 'data 4', 'two\n'] : []),
      '',
    )
  }
  await new Promise<void>((resolve, reject) => {
    const child = run('git', ['fast-import', '--quiet'], { cwd: root })
    child.child.stdin?.end(stream.join('\n') + '\n')
    child.then(() => resolve(), reject)
  })
  await git(root, 'reset', '-q', '--hard', 'main')
  expect((await git(root, 'rev-list', '--count', 'HEAD')).trim()).toBe('300')

  await openProject(page, root)
  await page.getByTestId('nav-git').click()
  await page.getByTestId('git-tab-history').click()

  // The first page has 100, scrolling brings the rest.
  const rows = page.getByTestId('commit-row')
  await expect(rows).toHaveCount(100)
  await page.getByTestId('history-more').scrollIntoViewIfNeeded()
  await expect(rows).toHaveCount(200, { timeout: 15_000 })
  await page.getByTestId('history-more').scrollIntoViewIfNeeded()
  await expect(rows).toHaveCount(300, { timeout: 15_000 })
  await expect(page.getByTestId('history-more')).toHaveCount(0)

  // Filter by text.
  await page.getByTestId('history-filter-text').fill('Änderung 150')
  await expect(rows).toHaveCount(1)
  await expect(page.getByTestId('commit-subject')).toHaveText('Änderung 150')
  await expect(page.getByTestId('commit-stats')).toContainText('1 Datei(en)')
  await expect(page.getByTestId('commit-file')).toHaveText(/a\.yml/)
  await expect(page.locator('[data-line="add"]')).toContainText('two')
  await page.getByTestId('history-filter-text').fill('gibt es nicht')
  await expect(page.getByTestId('history-empty')).toBeVisible()
  await page.getByTestId('history-filter-text').fill('')
  await expect(rows).toHaveCount(100)

  // Revert the commit that changed a.yml: a new commit takes it back.
  await page.getByTestId('history-filter-text').fill('Änderung 150')
  await expect(rows).toHaveCount(1)
  await page.getByTestId('commit-revert').click()
  await page.getByTestId('revert-confirm').click()
  await page.getByTestId('history-filter-text').fill('')
  await expect(rows.first()).toContainText('Revert')
  expect((await git(root, 'rev-list', '--count', 'HEAD')).trim()).toBe('301')
  expect((await git(root, 'show', 'HEAD:a.yml')).trim()).toBe('two'.replace('two', 'one'))
})

test('history: revert is not offered while there are uncommitted changes', async ({
  window: page,
}) => {
  const root = await repoWith({ 'a.yml': 'a\n' })
  await writeFile(join(root, 'a.yml'), 'b\n')
  await git(root, 'commit', '-q', '-am', 'Change')
  await openProject(page, root)
  await page.getByTestId('nav-git').click()
  await page.getByTestId('git-tab-history').click()
  await expect(page.getByTestId('commit-revert')).toBeEnabled()
  await writeFile(join(root, 'a.yml'), 'dirty\n')
  await expect(page.getByTestId('commit-revert')).toBeDisabled()
})

test('history: a revert without a Git identity asks for name and e-mail, then goes through', async ({
  window: page,
}) => {
  const root = await repoWith({ 'a.yml': 'a\n' })
  await writeFile(join(root, 'a.yml'), 'b\n')
  await git(root, 'commit', '-q', '-am', 'Change')
  // An empty name is refused by Git whatever the machine's own configuration says.
  await git(root, 'config', '--local', 'user.name', '')
  await git(root, 'config', '--local', 'user.email', 'x@example.com')
  await openProject(page, root)
  await page.getByTestId('nav-git').click()
  await page.getByTestId('git-tab-history').click()
  await page.getByTestId('commit-revert').click()
  await page.getByTestId('revert-confirm').click()
  await expect(page.getByTestId('identity-form')).toBeVisible()
  await expect(page.getByTestId('revert-confirm')).toBeDisabled()
  await page.getByTestId('identity-name').fill('Test Person')
  await page.getByTestId('identity-email').fill('test@example.com')
  await page.getByTestId('identity-scope').selectOption('local')
  await page.getByTestId('identity-save').click()
  await expect(page.getByTestId('identity-form')).toHaveCount(0)
  await page.getByTestId('revert-confirm').click()
  await expect(page.getByTestId('commit-row').first()).toContainText('Revert')
  expect((await git(root, 'rev-list', '--count', 'HEAD')).trim()).toBe('3')
})
