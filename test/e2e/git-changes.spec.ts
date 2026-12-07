import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { git, repoWith } from './git'

test('changes: a file edited outside shows with its diff, both views, ticks stay, discard restores', async ({
  window: page,
}) => {
  const root = await repoWith({ 'a.yml': 'one\ntwo\nthree\n', 'b.yml': 'b\n' })
  await openProject(page, root)
  await page.getByTestId('nav-git').click()
  await expect(page.getByTestId('changes-empty')).toBeVisible()

  // Edited and created outside of the app: they appear without reloading.
  await writeFile(join(root, 'a.yml'), 'one\nzwei\nthree\nfour')
  await writeFile(join(root, 'neu.yml'), 'new\n')
  const rows = page.getByTestId('change-row')
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: 'a.yml' }).getByTestId('change-kind')).toHaveText('M')
  await expect(rows.filter({ hasText: 'neu.yml' }).getByTestId('change-kind')).toHaveText('U')
  // New files are ticked.
  await expect(page.getByTestId('change-summary')).toHaveText('2 von 2 ausgewählt')

  // The first file is shown; its diff has numbers and the sign of each line.
  await expect(page.getByTestId('diff-title')).toHaveText('a.yml')
  await expect(page.locator('[data-line="del"]')).toContainText('two')
  await expect(page.locator('[data-line="add"]').first()).toContainText('zwei')
  await expect(page.getByTestId('diff')).toContainText('kein Zeilenumbruch am Ende')
  await page.getByTestId('diff-mode-split').click()
  await expect(page.getByTestId('diff')).toHaveAttribute('data-mode', 'split')
  await page.getByTestId('diff-mode-unified').click()

  // A tick survives an update, a new file's diff opens on click.
  await rows.filter({ hasText: 'a.yml' }).getByTestId('change-check').uncheck()
  await writeFile(join(root, 'b.yml'), 'b2\n')
  await expect(rows).toHaveCount(3)
  await expect(rows.filter({ hasText: 'a.yml' }).getByTestId('change-check')).not.toBeChecked()
  await expect(page.getByTestId('change-summary')).toHaveText('2 von 3 ausgewählt')
  await rows.filter({ hasText: 'neu.yml' }).getByTestId('change-open').click()
  await expect(page.getByTestId('diff-title')).toHaveText('neu.yml')
  await expect(page.locator('[data-line="add"]')).toContainText('new')

  // Discard: the edited file is back, the new one is gone.
  await rows.filter({ hasText: 'a.yml' }).click({ button: 'right' })
  await page.getByTestId('change-discard').click()
  await page.getByTestId('discard-confirm').click()
  await expect(rows).toHaveCount(2)
  expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('one\ntwo\nthree\n')
  await page.getByTestId('change-discard-all').click()
  await page.getByTestId('discard-confirm').click()
  await expect(page.getByTestId('changes-empty')).toBeVisible()
  expect((await git(root, 'status', '--porcelain')).trim()).toBe('')
})
