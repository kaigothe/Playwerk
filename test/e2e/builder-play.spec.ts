import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import { execFileSync } from 'node:child_process'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

/*
 * The properties of a play in the Baukasten (M8-09): name, hosts (with the number of servers it
 * matches), become and become_user, written into the YAML, saved to the file.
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

const SITE = `# The playbook
- name: Web   # the first play
  hosts: all
  tasks:
    - name: Ping
      ansible.builtin.ping:
`

test('a play is chosen, its name, hosts and become are edited, and the file gets them', async ({
  window: page,
}) => {
  test.setTimeout(240_000)
  const root = await repoWith({
    'site.yml': SITE,
    'inventory/hosts.yml':
      'all:\n  children:\n    web:\n      hosts:\n        h1:\n        h2:\n    db:\n      hosts:\n        h3:\n',
  })
  await openProject(page, root)
  await page.getByTestId('nav-builder').click()
  await expect(page.getByTestId('builder-area')).toBeVisible()
  await expect(page.getByTestId('block-row').filter({ hasText: 'Ping' })).toHaveCount(1, {
    timeout: 60_000,
  })

  // Choosing the play shows its properties.
  await page.locator('[data-testid="block-row"][data-type="play"]').first().click()
  await expect(page.getByTestId('play-form')).toBeVisible()
  await expect(page.getByTestId('field-name')).toHaveValue('Web')
  await expect(page.getByTestId('play-hosts-count')).toHaveAttribute('data-count', '3', {
    timeout: 30_000,
  })

  // The name shows in the flow at once.
  await page.getByTestId('field-name').fill('Webserver')
  await page.getByTestId('field-name').blur()
  await expect(
    page.locator('[data-testid="block-row"][data-type="play"]').filter({ hasText: 'Webserver' }),
  ).toHaveCount(1, { timeout: 20_000 })

  // The hosts: a group of the inventory; the count follows it.
  await page.getByTestId('field-hosts').fill('web')
  await page.getByTestId('field-hosts').blur()
  await expect(page.getByTestId('play-hosts-count')).toHaveAttribute('data-count', '2')
  // The inventory is offered while typing: all, its groups and its servers.
  const offered = await page
    .getByTestId('suggestions-hosts')
    .locator('option')
    .evaluateAll((items) => items.map((item) => (item as HTMLOptionElement).value))
  expect(offered).toEqual(expect.arrayContaining(['all', 'web', 'db', 'h1', 'h2', 'h3']))

  // become_user is locked until become is on.
  await expect(page.getByTestId('field-become_user')).toBeDisabled()
  await page.getByTestId('field-become').selectOption('true')
  await expect(page.getByTestId('field-become_user')).toBeEnabled()
  await page.getByTestId('field-become_user').fill('root')
  await page.getByTestId('field-become_user').blur()

  // Save: the file has exactly these changes, the comments are still there.
  await page.getByTestId('builder-area-save').click()
  await expect(page.getByTestId('builder-area-dirty')).toHaveCount(0)
  const onDisk = await readFile(join(root, 'site.yml'), 'utf8')
  const [play] = parse(onDisk) as Array<Record<string, unknown>>
  expect(play).toMatchObject({
    name: 'Webserver',
    hosts: 'web',
    become: true,
    become_user: 'root',
  })
  expect(onDisk).toContain('# The playbook')
  expect(onDisk).toContain('# the first play')
  expect(onDisk).toContain('ansible.builtin.ping')
  // gather_facts was never touched: nothing was written for it.
  expect(onDisk).not.toContain('gather_facts')
})
