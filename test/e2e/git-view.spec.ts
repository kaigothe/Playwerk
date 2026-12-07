import { expect, openProject, test } from './fixtures'
import { git, repoWith, tempDir } from './git'

test('the Git area shows the empty state without a repository, and branch and tabs with one', async ({
  window: page,
}) => {
  const plain = await tempDir('plain')
  await openProject(page, plain)
  await page.getByTestId('nav-git').click()
  await expect(page.getByTestId('git-empty-no-repo')).toBeVisible()
  await expect(page.getByTestId('git-setup')).toBeVisible()
  await page.getByTestId('nav-project').click()

  const root = await repoWith({ 'a.yml': 'a\n' })
  await openProject(page, root)
  await page.getByTestId('nav-git').click()
  await expect(page.getByTestId('git-branch')).toContainText('main')
  // No remote yet: the sync button asks to connect one.
  await expect(page.getByTestId('git-sync')).toHaveAttribute('data-kind', 'connect')
  await expect(page.getByTestId('git-tab-changes')).toHaveAttribute('aria-selected', 'true')
  await page.getByTestId('git-tab-history').click()
  await expect(page.getByTestId('git-tab-history')).toHaveAttribute('aria-selected', 'true')

  // A branch switched outside of the app shows up without reloading anything.
  await git(root, 'switch', '-q', '-c', 'feature')
  await expect(page.getByTestId('git-branch')).toContainText('feature')
})
