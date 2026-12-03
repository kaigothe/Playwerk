import { execFileSync } from 'node:child_process'
import { cp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, launchApp, openProject, test } from './fixtures'
import { tempDir } from './git'

const fixture = resolve(import.meta.dirname, '../fixtures/projekt-basis')
const vaultFile = 'inventory/group_vars/prod/vault.yml'
const hasVault = (() => {
  try {
    execFileSync('ansible-vault', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

async function editorText(page: Page): Promise<string> {
  return (await page.locator('.monaco-editor .view-lines').innerText()).replaceAll(' ', ' ')
}

async function projectCopy(): Promise<string> {
  const root = await tempDir('vault')
  await cp(fixture, root, { recursive: true })
  return root
}

test.skip(!hasVault && !process.env['CI'], 'ansible-vault is not installed')

test('an encrypted file stays closed until its vault is unlocked; editing saves it encrypted', async ({
  window: page,
}) => {
  const password = (await readFile(join(fixture, '.vault-pass-test'), 'utf8')).trim()
  const root = await projectCopy()
  await openProject(page, root)

  await page.getByTestId('row-inventory').click()
  await page.getByTestId('row-inventory/group_vars').click()
  await page.getByTestId('row-inventory/group_vars/prod').click()
  await page.getByTestId(`row-${vaultFile}`).click()

  // The vault asks for its password; a wrong one is refused.
  await expect(page.getByTestId('vault-dialog')).toBeVisible()
  await page.getByTestId('vault-password').fill('falsch')
  await page.getByTestId('vault-submit').click()
  await expect(page.getByTestId('vault-wrong')).toBeVisible()

  await page.getByTestId('vault-password').fill(password)
  await page.getByTestId('vault-submit').click()
  await expect(page.getByTestId('vault-dialog')).toHaveCount(0)
  await expect(page.getByTestId('monaco')).toBeVisible()
  await expect(page.getByTestId(`tab-${vaultFile}`).getByTestId('vault-badge')).toBeVisible()
  expect(await editorText(page)).toContain('vault_')
  await expect(page.locator('[data-testid^="vault-chip-"]').first()).toHaveAttribute(
    'data-unlocked',
    'true',
  )

  // Change the text and save: the file on disk is still encrypted, and the vault shows the change.
  await page.locator('.monaco-editor .native-edit-context').focus()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.type('# edited in Playwerk\n')
  await page.keyboard.press('ControlOrMeta+s')
  await expect(page.getByTestId(`tab-${vaultFile}`).getByTestId('dirty-marker')).toHaveCount(0)

  const onDisk = await readFile(join(root, vaultFile), 'utf8')
  expect(onDisk.startsWith('$ANSIBLE_VAULT;')).toBe(true)
  expect(onDisk).not.toContain('edited in Playwerk')
  const shown = execFileSync(
    'ansible-vault',
    ['view', '--vault-password-file', join(root, '.vault-pass-test'), vaultFile],
    { cwd: root, encoding: 'utf8' },
  )
  expect(shown).toContain('# edited in Playwerk')
})

test('a password kept in the keychain unlocks the vault again after a restart', async ({
  userDataDir,
}) => {
  test.setTimeout(120_000)
  const password = (await readFile(join(fixture, '.vault-pass-test'), 'utf8')).trim()
  const root = await projectCopy()
  const env = { PLAYWERK_TEST_FAKE_KEYCHAIN: '1' }

  const first = await launchApp(userDataDir, env)
  const page = await first.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await openProject(page, root)
  await page.getByTestId('row-inventory').click()
  await page.getByTestId('row-inventory/group_vars').click()
  await page.getByTestId('row-inventory/group_vars/prod').click()
  await page.getByTestId(`row-${vaultFile}`).click()
  await page.getByTestId('vault-password').fill(password)
  await expect(page.getByTestId('vault-remember')).toBeChecked()
  await page.getByTestId('vault-submit').click()
  await expect(page.getByTestId('monaco')).toBeVisible()
  await first.close()

  // Nothing in the app's own files shows the password.
  const settings = await readFile(join(userDataDir, 'vault-secrets.json'), 'utf8')
  expect(settings).not.toContain(password)

  const second = await launchApp(userDataDir, env)
  const again = await second.firstWindow()
  await again.waitForLoadState('domcontentloaded')
  await openProject(again, root)
  await again.getByTestId('row-inventory').click()
  await again.getByTestId('row-inventory/group_vars').click()
  await again.getByTestId('row-inventory/group_vars/prod').click()
  await again.getByTestId(`row-${vaultFile}`).click()
  // No dialog: the file opens as text.
  await expect(again.getByTestId('monaco')).toBeVisible()
  await expect(again.getByTestId('vault-dialog')).toHaveCount(0)
  await second.close()
})
