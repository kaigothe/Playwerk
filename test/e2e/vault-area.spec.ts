import { execFileSync } from 'node:child_process'
import { cp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { tempDir } from './git'

const fixture = resolve(import.meta.dirname, '../fixtures/projekt-basis')
const hasVault = (() => {
  try {
    execFileSync('ansible-vault', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

test.skip(!hasVault && !process.env['CI'], 'ansible-vault is not installed')

test('the Vault area lists the IDs of the project; unlocking and locking shows in the card', async ({
  window: page,
}) => {
  test.setTimeout(120_000)
  const password = (await readFile(join(fixture, '.vault-pass-test'), 'utf8')).trim()
  const root = await tempDir('vault-area')
  await cp(fixture, root, { recursive: true })
  await openProject(page, root)
  await page.getByTestId('nav-vault').click()

  // The encrypted files of the project name the ID before anything is unlocked.
  const card = page.locator('[data-testid="vault-card"][data-id="default"]')
  await expect(card).toBeVisible({ timeout: 30_000 })
  await expect(card.getByTestId('vault-card-state')).toHaveText('gesperrt')
  await expect(card.getByTestId('vault-card-files')).toContainText('Datei')
  await expect(page.getByTestId('vault-lock-all')).toBeDisabled()

  // Unlock through the dialog; the card follows.
  await card.getByTestId('vault-card-unlock').click()
  await page.getByTestId('vault-password').fill(password)
  await page.getByTestId('vault-submit').click()
  await expect(page.getByTestId('vault-dialog')).toHaveCount(0)
  await expect(card.getByTestId('vault-card-state')).toHaveText('entsperrt')
  await expect(page.getByTestId('vault-lock-all')).toBeEnabled()
  // The status bar says the same.
  await expect(page.getByTestId('vault-chip-default')).toHaveAttribute('data-unlocked', 'true')

  // Lock again, from the card.
  await card.getByTestId('vault-card-lock').click()
  await expect(card.getByTestId('vault-card-state')).toHaveText('gesperrt')
  await expect(page.getByTestId('vault-chip-default')).toHaveAttribute('data-unlocked', 'false')
})
