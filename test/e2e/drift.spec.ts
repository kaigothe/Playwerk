import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { tempDir } from './git'

const has = (command: string) => {
  try {
    execFileSync(command, ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

test.skip(!has('ansible-playbook') && !process.env['CI'], 'ansible is not installed')

test('regular checks: drift is found with its diff, a run aligns the server, the next check is quiet', async ({
  window: page,
}) => {
  test.setTimeout(240_000)
  const root = await tempDir('drift')
  await mkdir(join(root, 'inventory'))
  await writeFile(join(root, 'inventory/hosts.yml'), 'all:\n  hosts:\n    localhost:\n')
  await writeFile(
    join(root, 'site.yml'),
    `- name: Keep the managed file
  hosts: localhost
  connection: local
  gather_facts: false
  tasks:
    - name: Managed file
      ansible.builtin.copy:
        content: "managed\\n"
        dest: "{{ playbook_dir }}/managed.txt"
        mode: "0644"
`,
  )
  await openProject(page, root)
  await page.getByTestId('nav-run').click()
  await page.getByTestId('run-tab-drift').click()
  await expect(page.getByTestId('drift-empty')).toBeVisible()

  // Add a check: the playbook, all its servers.
  await page.getByTestId('drift-add-playbook').selectOption('site.yml')
  await page.getByTestId('drift-add-submit').click()
  const check = page.getByTestId('drift-check')
  await expect(check).toHaveCount(1)
  await expect(check.getByTestId('drift-status')).toHaveAttribute('data-status', 'never')
  // The setting is in the project file, in the repository.
  await expect
    .poll(async () => JSON.parse(await readFile(join(root, '.playwerk/project.json'), 'utf8')))
    .toMatchObject({ drift: { checks: [{ playbook: 'site.yml' }], intervalMinutes: 360 } })

  // The file does not exist yet: drift, with what the playbook would write. Nothing is changed.
  await page.getByTestId('drift-check-all').click()
  await expect(check.getByTestId('drift-status')).toHaveAttribute('data-status', 'drift', {
    timeout: 120_000,
  })
  await expect(page.getByTestId('drift-summary')).toContainText('1 Prüfung mit Drift')
  await expect(check.getByTestId('drift-host')).toContainText('localhost')
  await expect(check.getByTestId('drift-task')).toContainText('Managed file')
  await expect(check.getByTestId('drift-diff')).toContainText('+managed')
  await expect(readFile(join(root, 'managed.txt'), 'utf8')).rejects.toThrow()

  // It shows in the history as a drift run, apart from the user's runs.
  await check.getByTestId('drift-open-run').click()
  await expect(page.getByTestId('history-detail')).toBeVisible()
  await page.getByTestId('history-back').click()
  await page.getByTestId('run-tab-drift').click()

  // "Run to align" asks like every real run, then the file is as it should be.
  page.once('dialog', (dialog) => void dialog.accept())
  await page.getByTestId('drift-align').click()
  await expect(page.getByTestId('run-status')).toHaveAttribute('data-outcome', 'success', {
    timeout: 120_000,
  })
  expect(await readFile(join(root, 'managed.txt'), 'utf8')).toBe('managed\n')

  await page.getByTestId('run-tab-drift').click()
  await page.getByTestId('drift-check-all').click()
  await expect(page.getByTestId('drift-status')).toHaveAttribute('data-status', 'ok', {
    timeout: 120_000,
  })
  await expect(page.getByTestId('drift-summary')).toContainText('Kein Drift gefunden')
})
