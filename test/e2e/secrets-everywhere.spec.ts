import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { expect, launchApp, openProject, outputOf, test } from './fixtures'
import { tempDir } from './git'

/*
 * M5-09.2: after the app has used a vault password (unlock, remember in the keychain, a run with
 * vault values), neither the password nor a decrypted value may be found anywhere the app wrote:
 * its data folder (settings, database with the run history, recordings, logs), the project, and
 * what it printed. The keychain itself is the one place for the password, and there it is
 * encrypted (in tests a stand-in that does not store plain text either).
 */

const fixture = resolve(import.meta.dirname, '../fixtures/projekt-basis')
const has = (command: string) => {
  try {
    execFileSync(command, ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
test.skip(!has('ansible-vault') && !process.env['CI'], 'ansible is not installed')

/** Every file under `dir` (not following links) that contains one of the texts; "file → which". */
async function findSecrets(dir: string, needles: Record<string, string>): Promise<string[]> {
  const found: string[] = []
  const visit = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) await visit(path)
      else if (entry.isFile() && (await stat(path)).size < 64 * 1024 * 1024) {
        const content = await readFile(path)
        for (const [name, text] of Object.entries(needles))
          if (content.includes(Buffer.from(text))) found.push(`${relative(dir, path)} → ${name}`)
      }
    }
  }
  await visit(dir)
  return found
}

/** The decrypted value of the inline `db_password: !vault |` of the fixture. */
async function inlineSecret(root: string, passwordFile: string): Promise<string> {
  const lines = (await readFile(join(root, 'inventory/group_vars/prod/main.yml'), 'utf8')).split(
    '\n',
  )
  const start = lines.findIndex((line) => line.startsWith('db_password: !vault'))
  const block: string[] = []
  for (const line of lines.slice(start + 1)) {
    if (!/^\s+\S/.test(line)) break
    block.push(line.trim())
  }
  const file = join(await mkdtemp(join(tmpdir(), 'pw-inline-')), 'v.txt')
  await writeFile(file, `${block.join('\n')}\n`)
  try {
    return execFileSync(
      'ansible-vault',
      ['decrypt', '--vault-password-file', passwordFile, '--output', '-', file],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim()
  } finally {
    await rm(resolve(file, '..'), { recursive: true, force: true })
  }
}

test('the vault password and decrypted values appear in no file or output of the app', async ({
  userDataDir,
}) => {
  test.setTimeout(180_000)
  const root = await tempDir('secrets-everywhere')
  await cp(fixture, root, { recursive: true })
  const passwordFile = join(root, '.vault-pass-test')
  const password = (await readFile(passwordFile, 'utf8')).trim()
  const token = execFileSync(
    'ansible-vault',
    ['view', '--vault-password-file', passwordFile, 'inventory/group_vars/prod/vault.yml'],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  )
    .split('\n')
    .map((line) => /^vault_api_token:\s*(.+)$/.exec(line)?.[1]?.trim())
    .find(Boolean)!
  const dbPassword = await inlineSecret(root, passwordFile)
  expect([password.length, token.length, dbPassword.length].every((n) => n >= 8)).toBe(true)
  // The key file is part of the fixture, not something the app wrote.
  await rm(passwordFile)

  // The fixture's own README names its test password; only what the app adds counts.
  const needles = { password, 'decrypted file value': token, 'decrypted inline value': dbPassword }
  const before = await findSecrets(root, needles)

  const app = await launchApp(userDataDir, { PLAYWERK_TEST_FAKE_KEYCHAIN: '1' })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await openProject(page, root)

  // Unlock (and remember in the keychain), look at the decrypted file.
  const vaultFile = 'inventory/group_vars/prod/vault.yml'
  await page.getByTestId('row-inventory').click()
  await page.getByTestId('row-inventory/group_vars').click()
  await page.getByTestId('row-inventory/group_vars/prod').click()
  await page.getByTestId(`row-${vaultFile}`).click()
  await page.getByTestId('vault-password').fill(password)
  await expect(page.getByTestId('vault-remember')).toBeChecked()
  await page.getByTestId('vault-submit').click()
  await expect(page.getByTestId('monaco')).toBeVisible()
  await expect(page.locator('.monaco-editor .view-lines')).toContainText(/vault_/)

  // A run that uses the vault values (it asserts on them), kept in the history.
  await page.getByTestId('nav-run').click()
  await page.getByTestId('run-playbook').selectOption('playbooks/vault-demo.yml')
  await page.getByTestId('run-start').click()
  await expect(page.getByTestId('run-status')).toHaveAttribute('data-outcome', 'success', {
    timeout: 120_000,
  })
  await page.getByTestId('run-toggle-log').click()
  await expect(page.getByTestId('run-log')).toContainText('PLAY RECAP')
  // What the window shows of the run holds no secret either.
  const shown = await page.getByTestId('run-log').innerText()
  expect(shown).not.toContain(password)
  expect(shown).not.toContain(token)
  expect(shown).not.toContain(dbPassword)

  // The vault area lists places and names, never values.
  await page.getByTestId('nav-vault').click()
  const area = await page.locator('main').innerText()
  expect(area).not.toContain(token)
  expect(area).not.toContain(dbPassword)

  // The search itself works: a planted value is found, also in a nested folder.
  const control = await mkdtemp(join(tmpdir(), 'pw-control-'))
  await mkdir(join(control, 'a/b'), { recursive: true })
  await writeFile(join(control, 'a/b/log.txt'), `x ${token} y`)
  expect(await findSecrets(control, needles)).toEqual(['a/b/log.txt → decrypted file value'])
  await rm(control, { recursive: true, force: true })

  const printed = outputOf(app)
  await app.close()

  expect(await findSecrets(userDataDir, needles)).toEqual([])
  expect(await findSecrets(root, needles)).toEqual(before)
  for (const [name, text] of Object.entries(needles)) {
    expect(printed, `app output contains the ${name}`).not.toContain(text)
  }
})
