import { execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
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

test.skip(!has('ansible-playbook') && !process.env['CI'], 'ansible is not installed')

const environments = [
  { name: 'dev', groups: ['dev'], color: 'green', protection: 'none' },
  { name: 'prod', groups: ['prod'], color: 'red', protection: 'high' },
]

/** A copy of the test project with environments; the playbook writes a file we can look for. */
async function setup(page: Page) {
  const password = (await readFile(join(fixture, '.vault-pass-test'), 'utf8')).trim()
  const root = await tempDir('confirm')
  await cp(fixture, root, { recursive: true })
  await mkdir(join(root, '.playwerk'), { recursive: true })
  await writeFile(
    join(root, '.playwerk/project.json'),
    JSON.stringify({ version: 1, environments }),
  )
  // A playbook that writes one file per host, into the project.
  await writeFile(
    join(root, 'playbooks/marker.yml'),
    `- name: Marker
  hosts: all
  gather_facts: false
  tasks:
    - name: Write the marker
      ansible.builtin.copy:
        content: "marker\\n"
        dest: "{{ playbook_dir }}/../marker-{{ inventory_hostname }}.txt"
        mode: "0644"
`,
  )
  await openProject(page, root)
  // The inventory has an encrypted file: unlock the vault first.
  await page.getByRole('button', { name: 'Inventar' }).click()
  await page.getByTestId('inventory-unlock').click()
  await page.getByTestId('vault-password').fill(password)
  if ((await page.getByTestId('vault-remember').count()) > 0) {
    await page.getByTestId('vault-remember').uncheck()
  }
  await page.getByTestId('vault-submit').click()
  await expect(page.getByTestId('inv-group-dev')).toBeVisible()

  await page.getByRole('button', { name: 'Ausführen' }).click()
  await page.getByTestId('run-playbook').selectOption('playbooks/marker.yml')
  await page.getByTestId('run-mode-run').check()
  return root
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

test('a real run on a prod host asks for the name first: a wrong word starts nothing, the right one does', async ({
  window: page,
}) => {
  test.setTimeout(180_000)
  const root = await setup(page)
  await page.getByTestId('run-limit').selectOption('prod-web-01')
  await expect(page.getByTestId('run-environments')).toContainText('prod')
  await page.getByTestId('run-start').click()

  await expect(page.getByTestId('protected-dialog')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('protected-hosts')).toContainText('prod-web-01')
  await expect(page.getByTestId('environment-frame')).toHaveAttribute('data-color', 'red')

  await page.getByTestId('protected-type-prod').fill('prd')
  await expect(page.getByTestId('protected-confirm')).toBeDisabled()
  await page.getByTestId('protected-cancel').click()
  await expect(page.getByTestId('protected-dialog')).toHaveCount(0)
  expect(await exists(join(root, 'marker-prod-web-01.txt'))).toBe(false)

  await page.getByTestId('run-start').click()
  await page.getByTestId('protected-type-prod').fill('prod')
  await page.getByTestId('protected-confirm').click()
  await expect(page.getByTestId('run-status')).toHaveAttribute('data-outcome', 'success', {
    timeout: 120_000,
  })
  expect(await readFile(join(root, 'marker-prod-web-01.txt'), 'utf8')).toBe('marker\n')
  // Only the host that was asked for.
  expect(await exists(join(root, 'marker-dev-web-01.txt'))).toBe(false)
})

test('a real run only on dev needs no such confirmation, just the usual question', async ({
  window: page,
}) => {
  test.setTimeout(180_000)
  const root = await setup(page)
  await page.getByTestId('run-limit').selectOption('dev-web-01')
  page.once('dialog', (dialog) => void dialog.accept())
  await page.getByTestId('run-start').click()
  await expect(page.getByTestId('run-status')).toHaveAttribute('data-outcome', 'success', {
    timeout: 120_000,
  })
  await expect(page.getByTestId('protected-dialog')).toHaveCount(0)
  expect(await exists(join(root, 'marker-dev-web-01.txt'))).toBe(true)
})

test('after a check, the dialog shows what it found, and a changed file makes the check stale', async ({
  window: page,
}) => {
  test.setTimeout(240_000)
  const root = await setup(page)
  await page.getByTestId('run-limit').selectOption('prod-web-01')
  await page.getByTestId('run-mode-check').check()
  await page.getByTestId('run-start').click()
  await expect(page.getByTestId('run-status')).toHaveAttribute('data-outcome', 'success', {
    timeout: 120_000,
  })
  await expect(page.getByTestId('run-for-real')).toBeVisible()
  // The check changed nothing.
  expect(await exists(join(root, 'marker-prod-web-01.txt'))).toBe(false)

  await page.getByTestId('run-for-real').click()
  await expect(page.getByTestId('protected-changes')).toContainText(
    'prod-web-01: Write the marker',
    { timeout: 60_000 },
  )
  await expect(page.getByTestId('protected-stale')).toHaveCount(0)
  await page.getByTestId('protected-cancel').click()

  // Edit a file of the project: the check is stale now.
  await writeFile(join(root, 'README.md'), 'changed after the check\n')
  await page.getByTestId('run-for-real').click()
  await expect(page.getByTestId('protected-stale')).toBeVisible({ timeout: 60_000 })
})
