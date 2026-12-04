import { execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { tempDir } from './git'
import { MEMORY_LIMIT_MB, MEMORY_WARN_MB, measureAppMemory } from './memory'

const fixture = resolve(import.meta.dirname, '../fixtures/projekt-basis')
const has = (command: string) => {
  try {
    execFileSync(command, ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

test.skip(
  !(has('ansible-playbook') && has('ansible-inventory')) && !process.env['CI'],
  'ansible is not installed',
)

const environments = [
  { name: 'dev', groups: ['dev'], color: 'green', protection: 'none' },
  { name: 'prod', groups: ['prod'], color: 'red', protection: 'high' },
]

/**
 * The whole of v0.2 in one go (plan M2-11.1): choose a host, find where a value comes from, change
 * the value, see Ansible confirm it, run on prod with the confirmation, and describe the variable.
 */
test('v0.2 end to end: origin of a value, change, live value, protected run, description', async ({
  app,
  window: page,
}, testInfo) => {
  test.setTimeout(360_000)
  const password = (await readFile(join(fixture, '.vault-pass-test'), 'utf8')).trim()
  const root = await tempDir('gesamt02')
  await cp(fixture, root, { recursive: true })
  await mkdir(join(root, '.playwerk'), { recursive: true })
  await writeFile(
    join(root, '.playwerk/project.json'),
    JSON.stringify({ version: 1, environments }),
  )
  // The run writes the value the host has, so the file shows whether the change reached Ansible.
  await writeFile(
    join(root, 'playbooks/marker.yml'),
    `- name: Marker
  hosts: all
  gather_facts: false
  tasks:
    - name: Write the port
      ansible.builtin.copy:
        content: "port={{ http_port }}\\n"
        dest: "{{ playbook_dir }}/../marker-{{ inventory_hostname }}.txt"
        mode: "0644"
`,
  )

  // 1. Open the project and unlock the vault (the inventory has an encrypted file).
  await openProject(page, root)
  await page.getByRole('button', { name: 'Inventar' }).click()
  await page.getByTestId('inventory-unlock').click()
  await page.getByTestId('vault-password').fill(password)
  if ((await page.getByTestId('vault-remember').count()) > 0) {
    await page.getByTestId('vault-remember').uncheck()
  }
  await page.getByTestId('vault-submit').click()
  await expect(page.getByTestId('inv-group-dev')).toBeVisible()

  // 2. Choose a host and find where the value of `http_port` comes from.
  await page.getByRole('button', { name: 'Variablen' }).click()
  await page.getByTestId('variables-host').selectOption('prod-web-01')
  const port = page.getByTestId('variable-http_port')
  await expect(port.getByTestId('variable-value')).toHaveText('443')
  await expect(port.getByTestId('variable-source')).toHaveText(
    'inventory/host_vars/prod-web-01.yml:2',
  )
  await port.click()
  await expect(page.getByTestId('definition').first()).toHaveAttribute('data-winner', 'true')
  await expect(page.getByTestId('variable-reasons')).toContainText('beats')

  // 3. Jump to that line and change the value.
  await page.getByTestId('definition').first().getByTestId('variable-jump').click()
  await expect(page.getByTestId('tab-inventory/host_vars/prod-web-01.yml')).toBeVisible()
  await expect(page.getByTestId('editor-position')).toHaveText(/^2:/)
  await page.locator('.monaco-editor .native-edit-context').focus()
  await page.keyboard.press('End')
  for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace')
  await page.keyboard.type('8443')
  await page.keyboard.press('ControlOrMeta+s')
  await expect(
    page.getByTestId('tab-inventory/host_vars/prod-web-01.yml').getByTestId('dirty-marker'),
  ).toHaveCount(0)
  expect(await readFile(join(root, 'inventory/host_vars/prod-web-01.yml'), 'utf8')).toContain(
    'http_port: 8443',
  )

  // 4. The analysis sees the change, and so does Ansible when asked.
  await page.getByRole('button', { name: 'Variablen' }).click()
  await page.getByTestId('variables-reload').click()
  await expect(page.getByTestId('variable-http_port').getByTestId('variable-value')).toHaveText(
    '8443',
  )
  await page.getByTestId('variables-live').click()
  await expect(page.getByTestId('live-note')).toBeVisible({ timeout: 60_000 })
  const live = page.getByTestId('variable-http_port')
  await expect(live.getByTestId('live-value')).toHaveText('8443')
  await expect(live.getByTestId('live-comparison')).toHaveAttribute('data-comparison', 'same')
  // The secret of the vault is not on the screen until it is asked for.
  await expect(page.getByTestId('variable-db_password').getByTestId('live-value')).toHaveCount(0)

  // 5. A real run on prod asks for the name of the environment first.
  await page.getByRole('button', { name: 'Ausführen' }).click()
  await page.getByTestId('run-playbook').selectOption('playbooks/marker.yml')
  await page.getByTestId('run-mode-run').check()
  await page.getByTestId('run-limit').selectOption('prod-web-01')
  await page.getByTestId('run-start').click()
  await expect(page.getByTestId('protected-dialog')).toBeVisible({ timeout: 60_000 })
  await page.getByTestId('protected-type-prod').fill('prod')
  await page.getByTestId('protected-confirm').click()
  await expect(page.getByTestId('run-status')).toHaveAttribute('data-outcome', 'success', {
    timeout: 120_000,
  })
  expect(await readFile(join(root, 'marker-prod-web-01.txt'), 'utf8')).toBe('port=8443\n')

  // 6. Describe a variable in the library; the description is written to the project.
  await page.getByRole('button', { name: 'Variablen' }).click()
  await page.getByTestId('variables-tab-library').click()
  await page.getByTestId('library-app_env').click()
  await page.getByTestId('library-description').fill('dev, staging or prod.')
  await page.getByTestId('library-save').click()
  await expect(page.getByTestId('library-saved')).toBeVisible()
  expect(await readFile(join(root, 'docs/variables.yml'), 'utf8')).toContain(
    'description: dev, staging or prod.',
  )

  // 7. Memory after all of it (plan M2-11.2): the app's own processes against the budget.
  const report = await measureAppMemory(app)
  testInfo.annotations.push({
    type: 'memory',
    description: `app after the v0.2 scenario: ${report.totalMb} MB`,
  })
  console.log(`MEMORY after the v0.2 scenario: app ${report.totalMb} MB`)
  if (report.totalMb > MEMORY_WARN_MB) console.warn(`MEMORY above ${MEMORY_WARN_MB} MB`)
  expect(report.totalMb).toBeLessThan(MEMORY_LIMIT_MB)
})
