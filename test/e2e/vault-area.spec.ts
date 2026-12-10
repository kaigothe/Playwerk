import { execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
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

test('the Vault area shows where things are encrypted and encrypts a secret that stands in plain text', async ({
  window: page,
}) => {
  test.setTimeout(180_000)
  const password = (await readFile(join(fixture, '.vault-pass-test'), 'utf8')).trim()
  const root = await tempDir('vault-places')
  await cp(fixture, root, { recursive: true })
  // A made-up secret, assembled here so that nothing that looks like one sits in the source.
  const secret = ['plain', 'text', 'value'].join('-')
  await mkdir(join(root, 'group_vars'), { recursive: true })
  await writeFile(join(root, 'group_vars/extra.yml'), `db_password: ${secret}\nport: 80\n`)
  await openProject(page, root)
  await page.getByTestId('nav-vault').click()

  // The encrypted file of the project is listed by name and ID; the plain-text secret by name and place.
  await expect(page.getByTestId('vault-place').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('vault-place-entry').first()).toContainText('ID default')
  const gap = page.locator('[data-testid="vault-gap"][data-path="group_vars/extra.yml"]')
  await expect(gap).toContainText('db_password')
  await expect(page.getByTestId('vault-places')).not.toContainText(secret)

  // Locked: the button asks to unlock; then it encrypts and the gap closes.
  await gap.getByTestId('vault-gap-encrypt').click()
  await page.getByTestId('vault-password').fill(password)
  await page.getByTestId('vault-submit').click()
  await expect(page.getByTestId('vault-dialog')).toHaveCount(0)
  await expect(gap.getByTestId('vault-gap-encrypt')).toHaveText('Verschlüsseln')
  await gap.getByTestId('vault-gap-encrypt').click()
  await expect(gap).toHaveCount(0, { timeout: 30_000 })
  const onDisk = await readFile(join(root, 'group_vars/extra.yml'), 'utf8')
  expect(onDisk).toContain('db_password: !vault |')
  expect(onDisk).not.toContain(secret)

  // The new value shows up as a single value of that file.
  await page.getByTestId('vault-refresh').click()
  const place = page.locator('[data-testid="vault-place"][data-path="group_vars/extra.yml"]')
  await expect(place).toContainText('db_password', { timeout: 30_000 })

  // A click opens the file in the editor.
  await place.getByTestId('vault-place-open').click()
  await expect(page.getByTestId('nav-editor')).toHaveAttribute('aria-current', 'page')
})
