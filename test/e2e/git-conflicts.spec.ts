import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { git, repoWith } from './git'

test('conflicts: a pull stops in a rebase, the lens takes a side, mark resolved, continue, push', async ({
  window: page,
}) => {
  test.setTimeout(120_000)
  const root = await repoWith({ 'a.yml': 'base\n' })
  await git(root, 'config', '--local', 'user.name', 'Test')
  await git(root, 'config', '--local', 'user.email', 'test@example.com')
  const bare = join(await mkdtemp(join(tmpdir(), 'pw-e2e-conf-')), 'remote.git')
  await git(root, 'init', '-q', '--bare', '-b', 'main', bare)
  await git(root, 'remote', 'add', 'origin', bare)
  await git(root, 'push', '-q', '-u', 'origin', 'main')
  const other = join(await mkdtemp(join(tmpdir(), 'pw-e2e-conf-clone-')), 'other')
  await git(root, 'clone', '-q', bare, other)
  await git(other, 'config', 'user.name', 'Other')
  await git(other, 'config', 'user.email', 'other@example.com')
  await writeFile(join(other, 'a.yml'), 'theirs\n')
  await git(other, 'commit', '-q', '-am', 'theirs')
  await git(other, 'push', '-q')
  await writeFile(join(root, 'a.yml'), 'mine\n')
  await git(root, 'commit', '-q', '-am', 'mine')
  await git(root, 'fetch', '-q')

  await openProject(page, root)
  await page.getByTestId('nav-git').click()
  // Behind and ahead: the pull comes first, and the rebase stops.
  await expect(page.getByTestId('git-sync')).toHaveAttribute('data-kind', 'pull')
  await page.getByTestId('git-sync').click()
  await expect(page.getByTestId('git-sync-error')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('git-operation')).toHaveAttribute('data-operation', 'rebase')
  await expect(page.getByTestId('git-operation')).toContainText('Commit 1 von 1')
  await expect(page.getByTestId('git-conflict-count')).toContainText('1 Datei')
  await expect(page.getByTestId('git-operation-continue')).toBeDisabled()
  await expect(page.getByTestId('change-row').first()).toHaveAttribute('data-kind', 'conflicted')

  // In the editor the lens above the conflict keeps "mine" (the lower part during a rebase).
  await page.getByTestId('change-conflict-open').click()
  await page.getByText('Meine übernehmen').click({ timeout: 30_000 })
  await expect.poll(async () => page.locator('.view-lines').innerText()).not.toContain('<<<<<<<')
  await page.keyboard.press('ControlOrMeta+s')
  await expect.poll(() => readFile(join(root, 'a.yml'), 'utf8')).toBe('mine\n')

  await page.getByTestId('nav-git').click()
  await page.getByTestId('change-resolved-button').click()
  await expect(page.getByTestId('git-operation-continue')).toBeEnabled()
  await page.getByTestId('git-operation-continue').click()
  await expect(page.getByTestId('git-operation')).toHaveCount(0, { timeout: 20_000 })
  await expect(page.getByTestId('git-sync')).toHaveText('Push ↑1', { timeout: 20_000 })
  await page.getByTestId('git-sync').click()
  await expect(page.getByTestId('git-sync')).toHaveAttribute('data-kind', 'fetch', {
    timeout: 20_000,
  })
  expect((await git(bare, 'show', 'main:a.yml')).trim()).toBe('mine')
})

test('conflicts: cancelling a merge brings the old state back', async ({ window: page }) => {
  const root = await repoWith({ 'a.yml': 'base\n' })
  await git(root, 'config', '--local', 'user.name', 'Test')
  await git(root, 'config', '--local', 'user.email', 'test@example.com')
  await git(root, 'switch', '-q', '-c', 'side')
  await writeFile(join(root, 'a.yml'), 'side\n')
  await git(root, 'commit', '-q', '-am', 'side')
  await git(root, 'switch', '-q', 'main')
  await writeFile(join(root, 'a.yml'), 'main\n')
  await git(root, 'commit', '-q', '-am', 'main')
  await openProject(page, root)
  await page.getByTestId('nav-git').click()
  await page.getByTestId('git-branch').click()
  await page
    .getByTestId('branch-row')
    .filter({ hasText: 'side' })
    .getByTestId('branch-merge')
    .click()
  await expect(page.getByTestId('git-operation')).toHaveAttribute('data-operation', 'merge')
  await page.getByTestId('git-operation-abort').click()
  await expect(page.getByTestId('git-operation')).toHaveCount(0)
  expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('main\n')
})
