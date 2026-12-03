import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { expect, openProject, test } from './fixtures'

const fixture = resolve(import.meta.dirname, '../fixtures/projekt-praezedenz')
const hasInventory = (() => {
  try {
    execFileSync('ansible-inventory', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

test.skip(!hasInventory && !process.env['CI'], 'ansible-inventory is not installed')

test('for a host, the winner of each variable and its source are shown, and a click jumps to the line', async ({
  window: page,
}) => {
  await openProject(page, fixture)
  await page.getByRole('button', { name: 'Variablen' }).click()
  await page.getByTestId('variables-host').selectOption('web-1')

  // web-1 is in web and app (same depth, alphabetical): web wins.
  const row = page.getByTestId('variable-winner_check')
  await expect(row.getByTestId('variable-value')).toHaveText('web')
  await expect(row.getByTestId('variable-source')).toHaveText('inventory/group_vars/web.yml:2')

  // `shared` is defined on many levels: the playbook's host_vars wins and covers the rest.
  const shared = page.getByTestId('variable-shared')
  await expect(shared.getByTestId('variable-value')).toHaveText('playbook host_vars/web-1')
  await expect(shared.getByTestId('variable-covered')).not.toHaveText('0')
  await shared.click()
  await expect(page.getByTestId('definition').first()).toHaveAttribute('data-winner', 'true')
  await expect(page.getByTestId('variable-reasons')).toContainText('beats')

  // A click on a definition opens the file at its line.
  await page.getByTestId('definition').first().getByTestId('variable-jump').click()
  await expect(page.getByTestId('tab-host_vars/web-1.yml')).toBeVisible()
  await expect(page.getByTestId('editor-position')).toHaveText(/^2:/)
})

test('filters narrow the list', async ({ window: page }) => {
  await openProject(page, fixture)
  await page.getByRole('button', { name: 'Variablen' }).click()
  await page.getByTestId('variables-host').selectOption('prio-1')
  await expect(page.getByTestId('variable-prio_check').getByTestId('variable-value')).toHaveText(
    'high',
  )
  await page.getByTestId('variables-search').fill('prio')
  await expect(page.getByTestId('variable-winner_check')).toHaveCount(0)
  await expect(page.getByTestId('variable-prio_check')).toBeVisible()
})

test('live values are asked for on request and compared with the files', async ({
  window: page,
}) => {
  await openProject(page, fixture)
  await page.getByRole('button', { name: 'Variablen' }).click()
  await page.getByTestId('variables-host').selectOption('web-1')
  await expect(page.getByTestId('variable-shared')).toBeVisible()
  // Nothing is asked until the button is pressed.
  await expect(page.getByTestId('live-note')).toHaveCount(0)

  await page.getByTestId('variables-live').click()
  await expect(page.getByTestId('live-note')).toBeVisible({ timeout: 60_000 })
  const shared = page.getByTestId('variable-shared')
  await expect(shared.getByTestId('live-value')).toHaveText('playbook host_vars/web-1')
  await expect(shared.getByTestId('live-comparison')).toHaveAttribute('data-comparison', 'same')
})

test('facts are collected on request, shown with the time, and cached', async ({
  window: page,
}) => {
  test.setTimeout(240_000)
  await openProject(page, fixture)
  await page.getByRole('button', { name: 'Variablen' }).click()
  await page.getByTestId('variables-host').selectOption('web-1')
  await page.getByTestId('variables-tab-facts').click()
  await page.getByTestId('facts-load').click()
  await expect(page.getByTestId('facts-time')).toContainText('Frisch', { timeout: 200_000 })
  await expect(page.getByTestId('fact-ansible_os_family')).toBeVisible()
  await page.getByTestId('facts-search').fill('os_family')
  await expect(page.getByTestId('fact-ansible_hostname')).toHaveCount(0)

  // After a restart of the view (another host and back) the cache answers.
  await page.getByTestId('variables-tab-variables').click()
  await page.getByTestId('variables-host').selectOption('prio-1')
  await page.getByTestId('variables-host').selectOption('web-1')
  await page.getByTestId('variables-tab-facts').click()
  await page.getByTestId('facts-load').click()
  await expect(page.getByTestId('facts-time')).toContainText('Zwischenspeicher', {
    timeout: 20_000,
  })
})

test('the library lists variables, and a description is written to the file', async ({
  window: page,
}) => {
  const { cp, mkdtemp, readFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const base = resolve(import.meta.dirname, '../fixtures/projekt-basis')
  const copy = join(await mkdtemp(join(tmpdir(), 'playwerk-lib-')), 'project')
  await cp(base, copy, { recursive: true })

  await openProject(page, copy)
  await page.getByRole('button', { name: 'Variablen' }).click()
  await page.getByTestId('variables-tab-library').click()

  // A variable nobody describes is flagged.
  const undocumented = page.getByTestId('library-app_env')
  await expect(undocumented.getByTestId('library-undocumented')).toBeVisible()
  await page.getByTestId('library-filter').selectOption('undocumented')
  await expect(page.getByTestId('library-http_port')).toHaveCount(0)
  await page.getByTestId('library-filter').selectOption('all')

  await undocumented.click()
  await expect(page.getByTestId('library-target')).toContainText('docs/variables.yml')
  await expect(page.getByTestId('library-definition').first()).toBeVisible()
  await page.getByTestId('library-description').fill('dev, staging or prod.')
  await page.getByTestId('library-save').click()
  await expect(page.getByTestId('library-saved')).toContainText('docs/variables.yml')

  const written = await readFile(join(copy, 'docs/variables.yml'), 'utf8')
  expect(written).toContain('description: dev, staging or prod.')
  await expect(page.getByTestId('library-app_env').getByTestId('library-undocumented')).toHaveCount(
    0,
  )
})
