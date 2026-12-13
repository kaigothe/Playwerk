import { execFileSync } from 'node:child_process'
import { cp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { repoWith, tempDir } from './git'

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

const lines = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => `v${from + i}: ${from + i}`).join('\n')

test('the graph shows where the values of a host come from, also with 300 variables', async ({
  window: page,
}) => {
  const root = await repoWith({
    'inventory/hosts.yml': 'all:\n  children:\n    web:\n      hosts:\n        h1:\n',
    'inventory/group_vars/all.yml': `${lines(0, 300)}\n`,
    'inventory/group_vars/web.yml': `${lines(0, 120)}\n`,
    'inventory/host_vars/h1.yml': `${lines(0, 60)}\n`,
  })
  await openProject(page, root)
  await page.getByRole('button', { name: 'Variablen' }).click()
  await page.getByTestId('variables-host').selectOption('h1')
  await expect(page.getByTestId('variable-v0')).toBeVisible()

  // 300 variables: one line per place, drawn within a few seconds.
  const started = Date.now()
  await page.getByTestId('variables-tab-graph').click()
  await expect(page.getByTestId('graph-source')).toHaveCount(3, { timeout: 10_000 })
  await expect(page.getByTestId('graph-host')).toBeVisible()
  console.log(`graph with 300 variables visible after ${Date.now() - started} ms`)
  expect(Date.now() - started).toBeLessThan(8_000)
  await expect(page.getByTestId('graph-mode')).toHaveAttribute('data-detailed', 'false')
  // The strongest place (the host's own file) gives 60 values.
  await expect(
    page.getByTestId('graph-source').filter({ hasText: 'host_vars/h1.yml' }),
  ).toContainText('60')

  // Narrowed down to a few variables: one node per variable.
  await page.getByTestId('variables-search').fill('v29')
  await expect(page.getByTestId('graph-mode')).toHaveAttribute('data-detailed', 'true')
  await expect(page.getByTestId('graph-variable')).toHaveCount(11)
  await expect(page.locator('.react-flow__edge.playwerk-edge-covered').first()).toBeAttached()

  // A click on a variable leads to it in the list; a click on a place opens its file.
  await page.getByTestId('graph-variable').filter({ hasText: /^v29$/ }).click()
  await expect(page.getByTestId('variables-tab-variables')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('definition').first()).toBeVisible()
  await page.getByTestId('variables-tab-graph').click()
  await page.getByTestId('graph-source').filter({ hasText: 'group_vars/all.yml' }).first().click()
  await expect(page.getByTestId('tab-inventory/group_vars/all.yml')).toBeVisible()
})

test('a click on the server opens its properties and every variable with its value, secrets behind dots', async ({
  window: page,
}) => {
  const password = (await readFile(join(fixture, '.vault-pass-test'), 'utf8')).trim()
  const root = await tempDir('graph-host')
  await cp(fixture, root, { recursive: true })
  await openProject(page, root)
  // Unlock the vault the way the inventory asks for it.
  await page.getByRole('button', { name: 'Inventar' }).click()
  await page.getByTestId('inventory-unlock').click()
  await page.getByTestId('vault-password').fill(password)
  if ((await page.getByTestId('vault-remember').count()) > 0) {
    await page.getByTestId('vault-remember').uncheck()
  }
  await page.getByTestId('vault-submit').click()

  await page.getByRole('button', { name: 'Variablen' }).click()
  await page.getByTestId('variables-host').selectOption('prod-web-01')
  await page.getByTestId('variables-tab-graph').click()
  await expect(page.getByTestId('graph-host')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId('host-panel')).toHaveCount(0)

  await page.getByTestId('graph-host').click()
  const panel = page.getByTestId('host-panel')
  await expect(panel).toBeVisible()
  await expect(page.getByTestId('host-panel-name')).toHaveText('prod-web-01')
  await expect(page.getByTestId('host-panel-groups')).toContainText('prod')

  // The values are Ansible's own once loaded: http_port of this host is 443.
  const port = panel.locator('[data-testid="host-panel-variable"][data-name="http_port"]')
  await expect(port).toContainText('443', { timeout: 60_000 })

  // A secret is dots, and its clear text appears only while the pointer rests on it.
  const secret = panel.locator('[data-testid="host-panel-variable"][data-name="db_password"]')
  await expect(secret.getByTestId('live-dots')).toBeVisible()
  await expect(secret.getByTestId('live-value')).toHaveCount(0)
  await secret.getByTestId('live-vault').hover()
  await expect(secret.getByTestId('live-value')).toBeVisible({ timeout: 15_000 })
  await expect(secret.getByTestId('live-value')).not.toHaveText('')

  await page.getByTestId('host-panel-close').click()
  await expect(panel).toHaveCount(0)
})

for (const [name, count] of [
  ['a few variables', 3],
  ['300 variables', 300],
] as const) {
  test(`the graph is fitted into the view with a gap to the edge (${name})`, async ({
    window: page,
  }) => {
    const root = await repoWith({
      'inventory/hosts.yml': 'all:\n  children:\n    web:\n      hosts:\n        h1:\n',
      'inventory/group_vars/all.yml': `${lines(0, count)}\n`,
      'inventory/group_vars/web.yml': `${lines(0, count)}\n`,
      'inventory/host_vars/h1.yml': `${lines(0, count)}\n`,
    })
    await openProject(page, root)
    await page.getByRole('button', { name: 'Variablen' }).click()
    await page.getByTestId('variables-host').selectOption('h1')
    await page.getByTestId('variables-tab-graph').click()
    await expect(page.getByTestId('graph-host')).toBeVisible()

    // The view is fitted once the nodes are measured: wait until the gaps stop changing.
    const gaps = async () => {
      const canvas = (await page.getByTestId('graph-canvas').boundingBox())!
      const boxes = await page.locator('.react-flow__node').evaluateAll((nodes) =>
        nodes.map((node) => {
          const r = node.getBoundingClientRect()
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
        }),
      )
      return {
        left: Math.min(...boxes.map((b) => b.left)) - canvas.x,
        top: Math.min(...boxes.map((b) => b.top)) - canvas.y,
        right: canvas.x + canvas.width - Math.max(...boxes.map((b) => b.right)),
        bottom: canvas.y + canvas.height - Math.max(...boxes.map((b) => b.bottom)),
      }
    }
    await expect
      .poll(async () => Math.min(...Object.values(await gaps())), { timeout: 10_000 })
      .toBeGreaterThanOrEqual(30)
  })
}
