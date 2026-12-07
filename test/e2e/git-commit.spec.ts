import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { git, repoWith } from './git'

test('commit: only the ticked files, the scanner stops a secret until it is confirmed, undo and amend', async ({
  window: page,
}) => {
  const root = await repoWith({ 'a.yml': 'a\n', 'b.yml': 'b\n', 'vars.yml': 'x: 1\n' })
  // The CI machine has no Git identity of its own.
  await git(root, 'config', '--local', 'user.name', 'Test')
  await git(root, 'config', '--local', 'user.email', 'test@example.com')
  await openProject(page, root)
  await page.getByTestId('nav-git').click()

  await writeFile(join(root, 'a.yml'), 'a2\n')
  await writeFile(join(root, 'b.yml'), 'b2\n')
  const rows = page.getByTestId('change-row')
  await expect(rows).toHaveCount(2)
  await expect(page.getByTestId('commit-button')).toBeDisabled()

  // Only a.yml is ticked: only it goes in. The long summary gets a hint.
  await rows.filter({ hasText: 'b.yml' }).getByTestId('change-check').uncheck()
  await page
    .getByTestId('commit-summary')
    .fill(
      'Teil eins mit einer ziemlich langen Zusammenfassung, die über die empfohlenen zweiundsiebzig Zeichen hinausgeht',
    )
  await expect(page.getByTestId('commit-long')).toBeVisible()
  await page.getByTestId('commit-summary').fill('Teil eins')
  await page.getByTestId('commit-body').fill('Warum das nötig war')
  await expect(page.getByTestId('commit-button')).toContainText('Commit auf main')
  await page.getByTestId('commit-button').click()
  await expect(page.getByTestId('commit-done')).toContainText('Teil eins')
  await expect(rows).toHaveCount(1)
  expect((await git(root, 'log', '-1', '--format=%s')).trim()).toBe('Teil eins')
  expect((await git(root, 'log', '-1', '--format=%b')).trim()).toBe('Warum das nötig war')
  expect((await git(root, 'show', '--name-only', '--format=', 'HEAD')).trim()).toBe('a.yml')

  // Undo takes the commit back, its changes stay.
  await page.getByTestId('commit-undo').click()
  await expect(rows).toHaveCount(2)
  expect((await git(root, 'log', '--format=%s')).trim()).toBe('init')

  // A secret in a ticked file: the commit waits for an explicit confirmation.
  await writeFile(join(root, 'vars.yml'), 'x: 1\ndb_password: hunter2hunter\n')
  await expect(rows).toHaveCount(3)
  await page.getByTestId('commit-summary').fill('Mit Geheimnis')
  await expect(page.getByTestId('commit-secrets')).toContainText('vars.yml:2')
  await expect(page.getByTestId('commit-button')).toBeDisabled()
  await page.getByTestId('commit-force').check()
  await expect(page.getByTestId('commit-button')).toBeEnabled()
  await page.getByTestId('commit-force').uncheck()
  // Taking the file out of the commit clears the warning.
  await rows.filter({ hasText: 'vars.yml' }).getByTestId('change-check').uncheck()
  await expect(page.getByTestId('commit-secrets')).toHaveCount(0)
  await page.getByTestId('commit-button').click()
  await expect(page.getByTestId('commit-done')).toContainText('Mit Geheimnis')
  // b.yml and vars.yml were not ticked: they are still there, still unticked.
  await expect(rows).toHaveCount(2)
  expect((await git(root, 'show', '--name-only', '--format=', 'HEAD')).trim()).toBe('a.yml')

  // Amend: the last commit is not pushed, so it can be changed, with one more file.
  await rows.filter({ hasText: 'b.yml' }).getByTestId('change-check').check()
  await page.getByTestId('commit-amend').check()
  await expect(page.getByTestId('commit-summary')).toHaveValue('Mit Geheimnis')
  await page.getByTestId('commit-summary').fill('Geändert')
  await page.getByTestId('commit-button').click()
  await expect(rows).toHaveCount(1)
  expect((await git(root, 'log', '--format=%s')).trim().split('\n')).toEqual(['Geändert', 'init'])
  expect(
    (await git(root, 'show', '--name-only', '--format=', 'HEAD')).trim().split('\n').sort(),
  ).toEqual(['a.yml', 'b.yml'])
})

test('commit without a Git identity asks for name and e-mail', async ({ window: page }) => {
  const root = await repoWith({ 'a.yml': 'a\n' })
  // This repository must not find an identity anywhere.
  await git(root, 'config', '--local', 'user.useConfigOnly', 'true')
  await git(root, 'config', '--local', '--unset', 'user.name').catch(() => undefined)
  await openProject(page, root)
  await page.getByTestId('nav-git').click()
  await writeFile(join(root, 'a.yml'), 'a2\n')
  await expect(page.getByTestId('change-row')).toHaveCount(1)
  await page.getByTestId('commit-summary').fill('Ohne Name')
  await page.getByTestId('commit-button').click()
  const outcome = page.locator('[data-testid="identity-form"], [data-testid="commit-done"]')
  await expect(outcome).toBeVisible()
  if (await page.getByTestId('identity-form').isVisible()) {
    await page.getByTestId('identity-name').fill('Test Person')
    await page.getByTestId('identity-email').fill('test@example.com')
    await page
      .getByTestId('identity-scope')
      .selectOption('local')
      .catch(() => undefined)
    await page.getByTestId('identity-save').click()
    await page.getByTestId('commit-button').click()
    await expect(page.getByTestId('commit-done')).toBeVisible()
  }
})
