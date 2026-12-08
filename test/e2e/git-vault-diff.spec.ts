import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { git, tempDir, writeFiles } from './git'

const hasVault = (() => {
  try {
    execFileSync('ansible-vault', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

test.skip(!hasVault && !process.env['CI'], 'ansible-vault is not installed')

// Made-up values, put together here so nothing that looks like a secret sits in the source.
const password = ['vault', 'test', 'phrase'].join('-')
const before = ['old', 'value', 'one'].join('-')
const after = ['new', 'value', 'two'].join('-')

const encrypt = (root: string, file: string) =>
  execFileSync('ansible-vault', ['encrypt', '--vault-password-file', 'pw.txt', file], {
    cwd: root,
    stdio: 'ignore',
  })

test('vault diff: an encrypted file asks for the unlock, then shows keys with hidden values until told otherwise', async ({
  window: page,
}) => {
  test.setTimeout(90_000)
  const root = await tempDir('vault-diff')
  await writeFiles(root, {
    'pw.txt': `${password}\n`,
    'vault.yml': `db_user: admin\ndb_password: ${before}\n`,
  })
  encrypt(root, 'vault.yml')
  await git(root, 'init', '-q', '-b', 'main')
  await git(root, 'add', 'vault.yml')
  await git(root, 'commit', '-q', '-m', 'vault')
  await writeFile(join(root, 'vault.yml'), `db_user: admin\ndb_password: ${after}\n`)
  encrypt(root, 'vault.yml')

  await openProject(page, root)
  await page.getByTestId('nav-git').click()
  await page.locator('[data-testid="change-open"]').filter({ hasText: 'vault.yml' }).click()

  // Locked: only "changed" is known, with the way to unlock.
  await expect(page.getByTestId('vault-diff-locked')).toBeVisible()
  await page.getByTestId('vault-diff-unlock').click()
  await page.getByTestId('vault-password').fill(password)
  await page.getByTestId('vault-submit').click()

  // Unlocked: the key is there, the value is hidden, and the change is a change.
  await expect(page.getByTestId('vault-diff-reveal')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-line="add"]')).toContainText('db_password: ••••••••')
  await expect(page.locator('[data-line="del"]')).toContainText('db_password: ••••••••')
  await expect(page.getByTestId('diff-pane')).not.toContainText(after)
  await expect(page.getByTestId('diff-pane')).not.toContainText(before)

  // "Show values" is a switch of this view only; switching it off hides them again.
  await page.getByTestId('vault-diff-reveal').click()
  await expect(page.locator('[data-line="add"]')).toContainText(after)
  await expect(page.locator('[data-line="del"]')).toContainText(before)
  await page.getByTestId('vault-diff-reveal').click()
  await expect(page.getByTestId('diff-pane')).not.toContainText(after)
})
