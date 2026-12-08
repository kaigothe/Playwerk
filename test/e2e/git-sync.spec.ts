import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { git, repoWith } from './git'

test('sync: publish, fetch shows Pull, pull with open changes parks them, push, rejected push', async ({
  window: page,
}) => {
  test.setTimeout(90_000)
  const root = await repoWith({ 'a.yml': 'a\n' })
  // The CI machine has no Git identity; the stash and the commits need one.
  await git(root, 'config', '--local', 'user.name', 'Test')
  await git(root, 'config', '--local', 'user.email', 'test@example.com')
  const bare = join(await mkdtemp(join(tmpdir(), 'pw-e2e-bare-')), 'remote.git')
  await git(root, 'init', '-q', '--bare', '-b', 'main', bare)
  await git(root, 'remote', 'add', 'origin', bare)
  await openProject(page, root)
  await page.getByTestId('nav-git').click()

  // A branch without upstream is published.
  await expect(page.getByTestId('git-sync')).toHaveAttribute('data-kind', 'publish')
  await page.getByTestId('git-sync').click()
  await expect(page.getByTestId('git-sync')).toHaveAttribute('data-kind', 'fetch', {
    timeout: 20_000,
  })
  expect((await git(root, 'rev-parse', '--abbrev-ref', 'main@{u}')).trim()).toBe('origin/main')

  // Somebody else pushes: a fetch shows "Pull ↓1".
  const other = join(await mkdtemp(join(tmpdir(), 'pw-e2e-clone-')), 'other')
  await git(root, 'clone', '-q', bare, other)
  await git(other, 'config', 'user.name', 'Other')
  await git(other, 'config', 'user.email', 'other@example.com')
  await writeFile(join(other, 'o.yml'), 'o\n')
  await git(other, 'add', '-A')
  await git(other, 'commit', '-q', '-m', 'other')
  await git(other, 'push', '-q')
  await page.getByTestId('git-sync').click()
  await expect(page.getByTestId('git-sync')).toHaveAttribute('data-kind', 'pull', {
    timeout: 20_000,
  })
  await expect(page.getByTestId('git-sync')).toHaveText('Pull ↓1')

  // Open changes: the pull asks, parks, pulls and brings them back.
  await writeFile(join(root, 'a.yml'), 'mine\n')
  await expect(page.getByTestId('change-row')).toHaveCount(1)
  await page.getByTestId('git-sync').click()
  await page.getByTestId('pull-park').click()
  await expect(page.getByTestId('git-sync')).toHaveAttribute('data-kind', 'fetch', {
    timeout: 20_000,
  })
  expect(await readFile(join(root, 'o.yml'), 'utf8')).toBe('o\n')
  expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('mine\n')

  // A commit of our own: Push ↑1, then the push goes through.
  await git(root, 'commit', '-q', '-am', 'mine')
  await expect(page.getByTestId('git-sync')).toHaveText('Push ↑1', { timeout: 20_000 })
  await page.getByTestId('git-sync').click()
  await expect(page.getByTestId('git-sync')).toHaveAttribute('data-kind', 'fetch', {
    timeout: 20_000,
  })
  expect((await git(bare, 'rev-list', '--count', 'main')).trim()).toBe('3')

  // Somebody pushes again before us: the push is rejected with the hint to pull first.
  await git(other, 'pull', '-q', '--rebase')
  await writeFile(join(other, 'p.yml'), 'p\n')
  await git(other, 'add', '-A')
  await git(other, 'commit', '-q', '-m', 'other 2')
  await git(other, 'push', '-q')
  await git(root, 'commit', '-q', '--allow-empty', '-m', 'ours')
  await expect(page.getByTestId('git-sync')).toHaveText('Push ↑1', { timeout: 20_000 })
  await page.getByTestId('git-sync').click()
  await expect(page.getByTestId('git-sync-error')).toContainText('Pull', { timeout: 20_000 })
})
