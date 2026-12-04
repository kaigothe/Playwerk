import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { tempDir } from './git'
import { MEMORY_LIMIT_MB, measureAppMemory } from './memory'

test.skip(
  (() => {
    try {
      execFileSync('ansible-inventory', ['--version'], { stdio: 'ignore' })
      return false
    } catch {
      return !process.env['CI']
    }
  })(),
  'ansible-inventory is not installed',
)

const GROUPS = 12
const HOSTS_PER_GROUP = 25
const ROLES = 30
const VARS_PER_FILE = 12

/** A project of the size of a large team's: 300 hosts, 12 groups, 30 roles, about 400 YAML files. */
async function bigProject(): Promise<string> {
  const root = await tempDir('big')
  await mkdir(join(root, 'inventory/group_vars'), { recursive: true })
  await mkdir(join(root, 'inventory/host_vars'), { recursive: true })
  await mkdir(join(root, 'playbooks'), { recursive: true })
  const vars = (prefix: string) =>
    Array.from({ length: VARS_PER_FILE }, (_, i) => `${prefix}_var_${i}: value ${i}\n`).join('')

  let hosts = 'all:\n  children:\n'
  for (let g = 0; g < GROUPS; g++) {
    hosts += `    group${g}:\n      hosts:\n`
    for (let h = 0; h < HOSTS_PER_GROUP; h++) {
      const name = `g${g}-host-${h}`
      hosts += `        ${name}:\n          ansible_connection: local\n`
      await writeFile(join(root, `inventory/host_vars/${name}.yml`), vars(name.replace(/-/g, '_')))
    }
    await writeFile(join(root, `inventory/group_vars/group${g}.yml`), vars(`group${g}`))
  }
  await writeFile(join(root, 'inventory/hosts.yml'), hosts)
  await writeFile(join(root, 'inventory/group_vars/all.yml'), vars('everyone'))

  for (let r = 0; r < ROLES; r++) {
    await mkdir(join(root, `roles/role${r}/defaults`), { recursive: true })
    await mkdir(join(root, `roles/role${r}/tasks`), { recursive: true })
    await writeFile(join(root, `roles/role${r}/defaults/main.yml`), vars(`role${r}`))
    await writeFile(
      join(root, `roles/role${r}/tasks/main.yml`),
      `- name: Use a value\n  ansible.builtin.debug:\n    msg: "{{ role${r}_var_1 }} {{ everyone_var_2 }}"\n`,
    )
  }
  await writeFile(
    join(root, 'playbooks/site.yml'),
    `- name: All\n  hosts: all\n  gather_facts: false\n  roles:\n${Array.from({ length: ROLES }, (_, r) => `    - role${r}\n`).join('')}`,
  )
  return root
}

/**
 * Memory with a large project (plan M2-11.2): open it, load the inventory, look at the variables of
 * a host and at the library. The app's own processes stay within the budget.
 */
test('the app stays within the RAM budget with a project of 300 hosts', async ({
  app,
  window: page,
}, testInfo) => {
  test.setTimeout(240_000)
  const root = await bigProject()
  await openProject(page, root)
  await page.getByRole('button', { name: 'Inventar' }).click()
  await expect(page.getByTestId('inv-group-group0')).toBeVisible({ timeout: 120_000 })

  await page.getByRole('button', { name: 'Variablen' }).click()
  await page.getByTestId('variables-host').selectOption('g3-host-7')
  await expect(page.getByTestId('variable-g3_host_7_var_1')).toBeVisible({ timeout: 60_000 })
  await page.getByTestId('variables-tab-library').click()
  await expect(page.getByTestId('library-count')).toBeVisible({ timeout: 60_000 })

  const report = await measureAppMemory(app)
  testInfo.annotations.push({
    type: 'memory',
    description: `app with a project of 300 hosts: ${report.totalMb} MB`,
  })
  console.log(`MEMORY with 300 hosts: app ${report.totalMb} MB`)
  expect(report.totalMb).toBeLessThan(MEMORY_LIMIT_MB)
})
