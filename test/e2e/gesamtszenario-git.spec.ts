import { execFile } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, openProject, test } from './fixtures'
import { git, repoWith, tempDir } from './git'
import { MEMORY_LIMIT_MB, measureAppMemory } from './memory'

const run = promisify(execFile)

test('Git end to end: a project without Git → assistant → commit → branch → push → a change in a second clone → pull with a conflict → resolve → push', async ({
  window: page,
}) => {
  test.setTimeout(240_000)
  const root = await tempDir('git-scenario')
  await writeFile(join(root, 'site.yml'), '- hosts: all\n  tasks: []\n')
  const bare = join(await mkdtemp(join(tmpdir(), 'pw-scenario-')), 'remote.git')
  await git(tmpdir(), 'init', '-q', '--bare', '-b', 'main', bare)

  // 1. The assistant: repository, first commit, remote with upload.
  await openProject(page, root)
  await page.getByTestId('nav-git').click()
  await page.getByTestId('git-setup').click()
  await expect(page.getByTestId('setup-branch')).toHaveValue(/.+/)
  // The CI machine has no Git identity: the form appears there.
  if (
    await page
      .getByTestId('identity-form')
      .isVisible({ timeout: 2000 })
      .catch(() => false)
  ) {
    await page.getByTestId('identity-name').fill('Test')
    await page.getByTestId('identity-email').fill('test@example.com')
    await page.getByTestId('identity-save').click()
  }
  await expect(page.getByTestId('setup-identity')).toBeVisible()
  await page.getByTestId('setup-branch').fill('main')
  await page.getByTestId('setup-run').click()
  await page.getByTestId('setup-remote-url').fill(bare)
  await page.getByTestId('setup-check').click()
  await expect(page.getByTestId('setup-check-empty')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('setup-connect').click()
  await expect(page.getByTestId('setup-summary')).toBeVisible({ timeout: 30_000 })
  await page.getByTestId('setup-close').click()
  await expect(page.getByTestId('git-branch')).toHaveText('main')
  expect((await git(bare, 'rev-list', '--count', 'main')).trim()).toBe('1')

  // 2. A change, committed from the view, then pushed with the sync button.
  await writeFile(join(root, 'a.yml'), 'one\n')
  await expect(page.getByTestId('change-row')).toHaveCount(1)
  await page.getByTestId('commit-summary').fill('Erste Änderung')
  await page.getByTestId('commit-button').click()
  await expect(page.getByTestId('git-sync')).toHaveText('Push ↑1', { timeout: 20_000 })
  await page.getByTestId('git-sync').click()
  await expect(page.getByTestId('git-sync')).toHaveAttribute('data-kind', 'fetch', {
    timeout: 20_000,
  })
  expect((await git(bare, 'rev-list', '--count', 'main')).trim()).toBe('2')

  // 3. A branch: created from the menu, a commit on it, published, and back to main.
  await page.getByTestId('git-branch').click()
  await page.getByTestId('branch-new-name').fill('feature/x')
  await page.getByTestId('branch-create').click()
  await expect(page.getByTestId('git-branch')).toHaveText('feature/x')
  await writeFile(join(root, 'b.yml'), 'branch\n')
  await expect(page.getByTestId('change-row')).toHaveCount(1)
  await page.getByTestId('commit-summary').fill('Auf dem Branch')
  await page.getByTestId('commit-button').click()
  await expect(page.getByTestId('git-sync')).toHaveAttribute('data-kind', 'publish', {
    timeout: 20_000,
  })
  await page.getByTestId('git-sync').click()
  await expect(page.getByTestId('git-sync')).toHaveAttribute('data-kind', 'fetch', {
    timeout: 20_000,
  })
  expect((await git(bare, 'branch', '--list', 'feature/x')).trim()).toContain('feature/x')
  await page.getByTestId('git-branch').click()
  await page
    .getByTestId('branch-row')
    .filter({ hasText: 'main' })
    .first()
    .getByRole('button')
    .first()
    .click()
  await expect(page.getByTestId('git-branch')).toHaveText('main')

  // 4. A commit of our own on main, and one of somebody else on the same line, pushed from a second clone.
  await writeFile(join(root, 'a.yml'), 'mine\n')
  await expect(page.getByTestId('change-row')).toHaveCount(1)
  await page.getByTestId('commit-summary').fill('Meine Änderung')
  await page.getByTestId('commit-button').click()
  await expect(page.getByTestId('git-sync')).toHaveText('Push ↑1', { timeout: 20_000 })
  const other = join(await mkdtemp(join(tmpdir(), 'pw-scenario-clone-')), 'other')
  await git(tmpdir(), 'clone', '-q', bare, other)
  await git(other, 'config', 'user.name', 'Other')
  await git(other, 'config', 'user.email', 'other@example.com')
  await writeFile(join(other, 'a.yml'), 'theirs\n')
  await git(other, 'commit', '-q', '-am', 'Ihre Änderung')
  await git(other, 'push', '-q')
  await git(root, 'fetch', '-q')

  // 5. Behind and ahead: the pull stops in a conflict; resolve it, continue, push.
  await expect(page.getByTestId('git-sync')).toHaveAttribute('data-kind', 'pull', {
    timeout: 20_000,
  })
  await page.getByTestId('git-sync').click()
  await expect(page.getByTestId('git-operation')).toHaveAttribute('data-operation', 'rebase', {
    timeout: 20_000,
  })
  await expect(page.getByTestId('change-row').first()).toHaveAttribute('data-kind', 'conflicted')
  await writeFile(join(root, 'a.yml'), 'resolved\n')
  await page.getByTestId('change-resolved-button').click()
  await expect(page.getByTestId('git-operation-continue')).toBeEnabled()
  await page.getByTestId('git-operation-continue').click()
  await expect(page.getByTestId('git-operation')).toHaveCount(0, { timeout: 20_000 })
  await expect(page.getByTestId('git-sync')).toHaveText('Push ↑1', { timeout: 20_000 })
  await page.getByTestId('git-sync').click()
  await expect(page.getByTestId('git-sync')).toHaveAttribute('data-kind', 'fetch', {
    timeout: 20_000,
  })
  expect((await git(bare, 'show', 'main:a.yml')).trim()).toBe('resolved')
  // The history keeps both lines of work, in a straight line.
  expect((await git(root, 'rev-list', '--merges', '--count', 'main')).trim()).toBe('0')
  expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('resolved\n')
})

test('Git view memory: a repository with 5,000 commits, the history open and scrolled', async ({
  app,
  window: page,
}, testInfo) => {
  test.setTimeout(240_000)
  const root = await repoWith({ 'a.yml': 'one\n' })
  // 4,999 more commits in one go, from a stream.
  const stream: string[] = []
  for (let i = 1; i <= 4999; i++) {
    const body = `Änderung ${i}`
    stream.push(
      'commit refs/heads/main',
      `committer T <t@example.com> ${1_700_000_000 + i} +0000`,
      `data ${Buffer.byteLength(body)}`,
      body,
      ...(i === 1 ? ['from refs/heads/main^0'] : []),
      '',
    )
  }
  await new Promise<void>((resolve, reject) => {
    const child = run('git', ['fast-import', '--quiet'], { cwd: root })
    child.child.stdin?.end(stream.join('\n') + '\n')
    child.then(() => resolve(), reject)
  })
  await git(root, 'reset', '-q', '--hard', 'main')
  expect((await git(root, 'rev-list', '--count', 'HEAD')).trim()).toBe('5000')

  await openProject(page, root)
  await page.getByTestId('nav-git').click()
  await page.getByTestId('git-tab-history').click()
  const rows = page.getByTestId('commit-row')
  await expect(rows).toHaveCount(100)
  for (const count of [200, 300, 400]) {
    await page.getByTestId('history-more').scrollIntoViewIfNeeded()
    await expect(rows).toHaveCount(count, { timeout: 30_000 })
  }

  const report = await measureAppMemory(app)
  const summary = report.processes
    .map((p) => `${p.name ?? p.type} ${Math.round(p.workingSetMb)}`)
    .join(', ')
  testInfo.annotations.push({
    type: 'memory-git',
    description: `${report.totalMb} MB: ${summary}`,
  })
  console.log(`MEMORY Git view (5,000 commits): ${report.totalMb} MB — ${summary}`)
  // Linux counts shared pages once per process, so there the figure is only reported.
  if (process.platform === 'darwin') expect(report.totalMb).toBeLessThan(MEMORY_LIMIT_MB)
})
