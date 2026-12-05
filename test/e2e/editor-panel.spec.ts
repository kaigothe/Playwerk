import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { git, repoWith } from './git'

test('the explorer shows branch and changes, the editor a side panel with lint and the planned search', async ({
  window: page,
}) => {
  const root = await repoWith({ 'site.yml': '- hosts: all\n  tasks: []\n' })
  await openProject(page, root)

  // Foot of the explorer: the branch, and no changes yet.
  await expect(page.getByTestId('explorer-git')).toContainText('main')
  await expect(page.getByTestId('explorer-git')).toContainText('keine Änderungen')
  await writeFile(join(root, 'site.yml'), '- hosts: web\n  tasks: []\n')
  await expect(page.getByTestId('explorer-git')).toContainText('1 geändert', { timeout: 5000 })
  await git(root, 'add', '-A')

  await page.getByTestId('row-site.yml').click()
  const panel = page.getByTestId('editor-panel')
  await expect(page.getByTestId('tab-site.yml')).toBeVisible()
  await expect(panel).toBeVisible()
  await expect(page.getByTestId('panel-tab-lint')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('panel-lint-run')).toBeEnabled()

  // The AI search is planned: it says so.
  await page.getByTestId('panel-tab-search').click()
  await expect(page.getByTestId('panel-search-planned')).toContainText('Soll gebaut werden')

  // The panel can be closed, and opened again from the tab bar.
  await page.getByRole('button', { name: 'Seitenpanel schließen' }).click()
  await expect(panel).toHaveCount(0)
  await page.getByTestId('panel-open').click()
  await expect(page.getByTestId('editor-panel')).toBeVisible()
})
