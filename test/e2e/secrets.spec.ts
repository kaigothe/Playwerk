import { execFileSync } from 'node:child_process'
import { cp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { tempDir } from './git'

const fixture = resolve(import.meta.dirname, '../fixtures/projekt-basis')
const has = (command: string) => {
  try {
    execFileSync(command, ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

test.skip(!has('ansible-vault') && !process.env['CI'], 'ansible-vault is not installed')

test('a secret in the clear is found, encrypted with one click, and an exception needs a reason', async ({
  window: page,
}) => {
  test.setTimeout(120_000)
  const password = (await readFile(join(fixture, '.vault-pass-test'), 'utf8')).trim()
  const root = await tempDir('secrets')
  await cp(fixture, root, { recursive: true })
  await writeFile(
    join(root, 'inventory/group_vars/dev.yml'),
    'app_env: dev\nhttp_port: 8080\ndb_password: hunter2hunter\n',
  )
  await openProject(page, root)

  await page.getByRole('button', { name: 'Ausführen' }).click()
  await page.getByTestId('run-tab-check').click()
  await page.getByTestId('secrets-run').click()
  const finding = page.getByTestId('secret').filter({ hasText: 'inventory/group_vars/dev.yml:3' })
  await expect(finding).toBeVisible({ timeout: 60_000 })
  // The secret itself is not on screen.
  await expect(page.getByTestId('secrets-findings')).not.toContainText('hunter2hunter')
  // The test password of the fixture stands in a file on purpose: it is a finding too, or not, but the page shows no secret.

  // The vault is locked: the click asks for it.
  await finding.getByTestId('secret-encrypt').click()
  await expect(page.getByTestId('vault-dialog')).toBeVisible()
  await page.getByTestId('vault-password').fill(password)
  if ((await page.getByTestId('vault-remember').count()) > 0) {
    await page.getByTestId('vault-remember').uncheck()
  }
  await page.getByTestId('vault-submit').click()
  await expect(page.getByTestId('vault-dialog')).toHaveCount(0)

  await finding.getByTestId('secret-encrypt').click()
  await expect(finding).toHaveCount(0, { timeout: 60_000 })
  const text = await readFile(join(root, 'inventory/group_vars/dev.yml'), 'utf8')
  expect(text).toContain('db_password: !vault |')
  expect(text).not.toContain('hunter2hunter')
  expect(text).toContain('http_port: 8080')

  // An exception needs a reason, and is written to the project.
  await writeFile(
    join(root, 'inventory/group_vars/staging.yml'),
    'app_env: staging\napi_token: notarealtoken123\n',
  )
  await page.getByTestId('secrets-run').click()
  const other = page.getByTestId('secret').filter({ hasText: 'inventory/group_vars/staging.yml:2' })
  await expect(other).toBeVisible({ timeout: 60_000 })
  await other.getByTestId('secret-ignore').click()
  await expect(page.getByTestId('secret-ignore-save')).toBeDisabled()
  await page.getByTestId('secret-reason').fill('example data of the manual')
  await page.getByTestId('secret-ignore-save').click()
  await expect(other).toHaveCount(0, { timeout: 60_000 })
  expect(await readFile(join(root, '.playwerk/secrets-ignore'), 'utf8')).toContain(
    'inventory/group_vars/staging.yml  ansible-secret-variable  example data of the manual',
  )
})
