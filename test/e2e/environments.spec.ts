import { execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { tempDir } from './git'

const fixture = resolve(import.meta.dirname, '../fixtures/projekt-basis')
const hasInventory = (() => {
  try {
    execFileSync('ansible-inventory', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

test.skip(!hasInventory && !process.env['CI'], 'ansible-inventory is not installed')

async function projectWithEnvironments(environments: unknown[]): Promise<string> {
  const root = await tempDir('env')
  await cp(fixture, root, { recursive: true })
  await mkdir(join(root, '.playwerk'), { recursive: true })
  await writeFile(
    join(root, '.playwerk/project.json'),
    JSON.stringify({ version: 1, environments }),
  )
  return root
}

const dev = { name: 'dev', groups: ['dev'], color: 'green', protection: 'none' }
const prod = { name: 'prod', groups: ['prod'], color: 'red', protection: 'high' }

test('a prod host is marked red, and the window is framed while it is selected', async ({
  window: page,
}) => {
  const password = (await readFile(join(fixture, '.vault-pass-test'), 'utf8')).trim()
  const root = await projectWithEnvironments([dev, prod])
  await openProject(page, root)
  await page.getByRole('button', { name: 'Inventar' }).click()
  await page.getByTestId('inventory-unlock').click()
  await page.getByTestId('vault-password').fill(password)
  if ((await page.getByTestId('vault-remember').count()) > 0) {
    await page.getByTestId('vault-remember').uncheck()
  }
  await page.getByTestId('vault-submit').click()

  await expect(page.getByTestId('env-dot-prod-web-01').first()).toHaveAttribute('data-color', 'red')
  await expect(page.getByTestId('env-dot-dev-web-01').first()).toHaveAttribute(
    'data-color',
    'green',
  )

  await page.getByTestId('inv-host-prod-prod-web-01').click()
  await expect(page.getByTestId('env-badge')).toContainText('prod')
  await expect(page.getByTestId('environment-frame')).toHaveAttribute('data-color', 'red')

  await page.getByTestId('inv-host-dev-dev-web-01').click()
  await expect(page.getByTestId('environment-frame')).toHaveCount(0)
})

test('environments are set in the project view and written to .playwerk/project.json', async ({
  window: page,
}) => {
  const root = await projectWithEnvironments([])
  await openProject(page, root)
  await page.getByRole('button', { name: 'Projekt', exact: true }).click()

  await page.getByTestId('environment-add').click()
  await page.getByTestId('environment-name').fill('prod')
  await page.getByTestId('environment-groups').fill('prod')
  await page.getByTestId('environment-color').selectOption('red')
  await page.getByTestId('environment-protection').check()
  await page.getByTestId('environments-save').click()
  await expect(page.getByTestId('environments-saved')).toBeVisible()

  const saved = JSON.parse(await readFile(join(root, '.playwerk/project.json'), 'utf8'))
  expect(saved).toEqual({
    version: 1,
    environments: [{ name: 'prod', groups: ['prod'], color: 'red', protection: 'high' }],
  })
})
