import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { git, repoWith } from './git'

test('branches: create, change a file, switch and park, switch back and restore, rename, delete', async ({
  window: page,
}) => {
  const root = await repoWith({ 'a.yml': 'a\n' })
  // The CI machine has no Git identity; a stash and a commit need one.
  await git(root, 'config', '--local', 'user.name', 'Test')
  await git(root, 'config', '--local', 'user.email', 'test@example.com')
  await openProject(page, root)
  await page.getByTestId('nav-git').click()
  await expect(page.getByTestId('git-branch')).toHaveText('main')

  // A new branch from the current state.
  await page.getByTestId('git-branch').click()
  await page.getByTestId('branch-new-name').fill('feature/x')
  await page.getByTestId('branch-create').click()
  await expect(page.getByTestId('git-branch')).toHaveText('feature/x')
  expect((await git(root, 'branch', '--show-current')).trim()).toBe('feature/x')

  // An open change goes with the switch: parked on feature/x.
  await writeFile(join(root, 'a.yml'), 'changed\n')
  await expect(page.getByTestId('change-row')).toHaveCount(1)
  await page.getByTestId('git-branch').click()
  await page
    .getByTestId('branch-row')
    .filter({ hasText: 'main' })
    .first()
    .getByRole('button')
    .first()
    .click()
  await page.getByTestId('branch-park').click()
  await expect(page.getByTestId('git-branch')).toHaveText('main')
  expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('a\n')

  // Back: the parked change is offered.
  await page.getByTestId('git-branch').click()
  await page.getByTestId('branch-filter').fill('feature')
  await page.getByTestId('branch-row').first().getByRole('button').first().click()
  await expect(page.getByTestId('git-branch')).toHaveText('feature/x')
  await expect(page.getByTestId('git-parked')).toBeVisible()
  await page.getByTestId('git-restore-parked').click()
  await expect(page.getByTestId('git-parked')).toHaveCount(0)
  expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('changed\n')

  // Commit it, rename the branch, go to main and delete it (not merged: asks first).
  await git(root, 'commit', '-q', '-am', 'x', '--no-gpg-sign')
  await page.getByTestId('git-branch').click()
  await page
    .getByTestId('branch-row')
    .filter({ hasText: 'feature/x' })
    .getByTestId('branch-rename')
    .click()
  await page.getByTestId('branch-rename-name').fill('feature/y')
  await page.getByTestId('branch-rename-confirm').click()
  await expect(page.getByTestId('git-branch')).toHaveText('feature/y')
  await page.getByTestId('git-branch').click()
  await page
    .getByTestId('branch-row')
    .filter({ hasText: 'main' })
    .first()
    .getByRole('button')
    .first()
    .click()
  await expect(page.getByTestId('git-branch')).toHaveText('main')
  await page.getByTestId('git-branch').click()
  await page
    .getByTestId('branch-row')
    .filter({ hasText: 'feature/y' })
    .getByTestId('branch-delete')
    .click()
  await page.getByTestId('branch-delete-confirm').click()
  await page.getByTestId('branch-delete-confirm').click()
  await expect(page.getByTestId('branch-menu')).toHaveCount(0)
  expect((await git(root, 'branch', '--list', 'feature/y')).trim()).toBe('')
})
