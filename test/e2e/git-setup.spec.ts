import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { git, tempDir, writeFiles } from './git'

test('setup assistant: from the empty state to a push into a bare repository, then connect later', async ({
  window: page,
}) => {
  test.setTimeout(90_000)
  const root = await tempDir('setup')
  await writeFiles(root, { 'site.yml': '- hosts: all\n', '.vault_pass': 'x\n' })
  const bare = join(await mkdtemp(join(tmpdir(), 'pw-e2e-setup-')), 'remote.git')
  await git(tmpdir(), 'init', '-q', '--bare', '-b', 'main', bare)
  await openProject(page, root)
  await page.getByTestId('nav-git').click()
  await page.getByTestId('git-setup').click()

  // Step 1: the repository. The CI machine has no Git identity: the form appears there.
  await expect(page.getByTestId('setup-branch')).toHaveValue(/.+/)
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
  await page.getByTestId('setup-branch').fill('trunk')
  await page.getByTestId('setup-run').click()

  // Step 2: the address is checked, then connected and uploaded.
  await page.getByTestId('setup-remote-url').fill(bare)
  await page.getByTestId('setup-check').click()
  await expect(page.getByTestId('setup-check-empty')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('setup-connect').click()
  await expect(page.getByTestId('setup-summary')).toBeVisible({ timeout: 30_000 })
  await page.getByTestId('setup-close').click()

  expect((await git(root, 'branch', '--show-current')).trim()).toBe('trunk')
  expect((await git(root, 'ls-files')).split('\n')).toEqual(['.gitignore', 'site.yml', ''])
  expect((await git(bare, 'rev-list', '--count', 'trunk')).trim()).toBe('1')
  expect((await git(root, 'rev-parse', '--abbrev-ref', 'trunk@{u}')).trim()).toBe('origin/trunk')
  await expect(page.getByTestId('git-branch')).toHaveText('trunk')

  // A repository without remote: the sync button offers "connect" and opens step 2.
  const lone = await tempDir('lone')
  await writeFiles(lone, { 'a.yml': 'a\n' })
  await git(lone, 'init', '-q', '-b', 'main')
  await git(lone, 'add', '-A')
  await git(lone, 'commit', '-q', '-m', 'first')
  await openProject(page, lone)
  await page.getByTestId('nav-git').click()
  await expect(page.getByTestId('git-sync')).toHaveAttribute('data-kind', 'connect')
  await page.getByTestId('git-sync').click()
  await expect(page.getByTestId('setup-remote-url')).toBeVisible()
  await page.getByTestId('setup-later').click()
  await expect(page.getByTestId('setup-summary')).toBeVisible()
})
