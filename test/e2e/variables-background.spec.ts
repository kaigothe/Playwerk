import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

/*
 * The variables are read in the background (M8-06): when the area Variablen is opened, the list is
 * there already; a changed file shows in the open area without losing search and selection; and
 * nothing is asked of a server without a click on "Live".
 */
const hasInventory = (() => {
  try {
    execFileSync('ansible-inventory', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

test.skip(!hasInventory && !process.env['CI'], 'ansible-inventory is not installed')

const project = () =>
  repoWith({
    'inventory/hosts.yml': 'all:\n  children:\n    web:\n      hosts:\n        h1:\n',
    'inventory/group_vars/web.yml': 'nginx_port: 80\nnginx_user: www\nother_value: 1\n',
  })

test('the variables are ready when the area is opened, and follow a changed file', async ({
  window: page,
}) => {
  test.setTimeout(120_000)
  const root = await project()
  await openProject(page, root)

  // Wait a little without opening the area: the app reads the project in the background.
  await page.waitForTimeout(2500)
  await page.getByRole('button', { name: 'Variablen' }).click()
  await expect(page.getByTestId('variable-nginx_port')).toBeVisible({ timeout: 2000 })
  await expect(page.getByTestId('variables-host')).toHaveValue('h1')

  // Search and selection, then a file changes on the disk: the new value shows, the rest stays.
  await page.getByTestId('variables-search').fill('nginx')
  await page.getByTestId('variable-nginx_port').click()
  await expect(page.getByTestId('variable-detail')).toBeVisible()
  await writeFile(
    join(root, 'inventory/group_vars/web.yml'),
    'nginx_port: 8443\nnginx_user: www\nother_value: 1\n',
    'utf8',
  )
  await expect(page.getByTestId('variable-nginx_port').getByTestId('variable-value')).toHaveText(
    '8443',
    { timeout: 15_000 },
  )
  await expect(page.getByTestId('variables-search')).toHaveValue('nginx')
  await expect(page.getByTestId('variable-detail')).toBeVisible()
  await expect(page.getByTestId('variable-other_value')).toHaveCount(0)

  // Nothing from a server was asked for without a click.
  await expect(page.getByTestId('live-detail')).toHaveCount(0)
  await expect(page.getByTestId('live-loading')).toHaveCount(0)
})
