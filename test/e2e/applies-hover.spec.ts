import { execFileSync } from 'node:child_process'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

const hasInventory = (() => {
  try {
    execFileSync('ansible-inventory', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

test.skip(!hasInventory && !process.env['CI'], 'ansible-inventory is not installed')

test('on a variable of a group_vars file, the hover names the hosts it applies to', async ({
  window: page,
}) => {
  const root = await repoWith({
    'inventory/hosts.yml': [
      'all:',
      '  vars:',
      '    ansible_connection: local',
      '  children:',
      '    web:',
      '      hosts:',
      '        web-a:',
      '        web-b:',
      '    db:',
      '      hosts:',
      '        db-a:',
      '',
    ].join('\n'),
    'inventory/group_vars/all.yml': 'zz_port: 80\n',
    'inventory/group_vars/web.yml': 'zz_port: 8080\n',
  })
  await openProject(page, root)
  await page.getByTestId('row-inventory').click()
  await page.getByTestId('row-inventory/group_vars').click()
  await page.getByTestId('row-inventory/group_vars/all.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()

  await expect(async () => {
    await page
      .locator('.monaco-editor .view-line', { hasText: 'zz_port' })
      .locator('span span')
      .first()
      .hover()
    const hover = page.locator('.monaco-hover:not(.hidden)').first()
    // Wins for the host outside `web`; web-a and web-b are covered by the stronger group file.
    await expect(hover).toContainText('db-a', { timeout: 2_000 })
    await expect(hover).toContainText('web-a')
    await expect(hover).toContainText('web-b')
  }).toPass({ timeout: 30_000 })
})
