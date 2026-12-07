import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { appendFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { bigProject } from './big-project'
import { expect, launchApp, openProject, test } from './fixtures'
import { MEMORY_LIMIT_MB, measureAppMemory } from './memory'
import { PASSWORD, startShellServer } from './ssh-server'

/*
 * The whole of v0.3 in one go (plan M3-14.1): in a project of 300 hosts, find a module by what it
 * does in everyday language and put it into a playbook, see a template rendered for a server, run a
 * playbook, open terminals on a server, and look at its load. At the end the memory of all the
 * app's processes is measured with the AI model loaded, the language server running, three
 * terminals open and the large project loaded (M3-14.2).
 */

const has = (command: string) => {
  try {
    execFileSync(command, ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
test.skip(
  !(has('ansible-playbook') && has('ansible-inventory') && has('ansible-doc')) &&
    !process.env['CI'],
  'ansible is not installed',
)

const modelDir =
  process.env['PLAYWERK_TEST_AI_MODEL_DIR'] ?? resolve(import.meta.dirname, '../.cache/ai-model')
const hasModel =
  existsSync(join(modelDir, 'onnx/model.onnx')) && existsSync(join(modelDir, 'tokenizer.json'))

test('v0.3 end to end: module by everyday language, template preview, run, terminals, load; memory with everything loaded', async ({
  userDataDir,
}, testInfo) => {
  test.setTimeout(30 * 60_000)
  const { server, port } = await startShellServer()
  const sshDir = await mkdtemp(join(tmpdir(), 'playwerk-e2e-ssh-'))
  const app = await launchApp(userDataDir, {
    PLAYWERK_TEST_SSH_DIR: sshDir,
    ...(hasModel && { PLAYWERK_TEST_AI_MODEL_DIR: modelDir }),
  })
  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')

    // The large project (300 hosts, 30 roles), plus: a server the test SSH server stands in for,
    // a template, a playbook to put a module into and one to run.
    const root = await bigProject()
    await appendFile(
      join(root, 'inventory/hosts.yml'),
      `    servers:
      hosts:
        dev-box:
          ansible_host: 127.0.0.1
          ansible_port: ${port}
          ansible_user: tester
          ansible_password: ${PASSWORD}
`,
    )
    await appendFile(
      join(root, 'inventory/group_vars/all.yml'),
      'ansible_python_interpreter: "{{ ansible_playbook_python }}"\n',
    )
    await writeFile(
      join(root, 'neu.yml'),
      '- name: New\n  hosts: all\n  gather_facts: false\n  tasks:\n    - name: Ping\n      ansible.builtin.ping:\n',
    )
    await writeFile(
      join(root, 'motd.yml'),
      `- name: Write the message of the day
  hosts: g0-host-0
  gather_facts: false
  tasks:
    - name: Message
      ansible.builtin.copy:
        content: "{{ lookup('ansible.builtin.template', 'templates/motd.j2') }}"
        dest: "{{ playbook_dir }}/motd-out.txt"
        mode: "0644"
`,
    )
    await mkdir(join(root, 'templates'), { recursive: true })
    await writeFile(
      join(root, 'templates/motd.j2'),
      'Welcome to {{ inventory_hostname }} ({{ everyone_var_2 }})\n',
    )
    await openProject(page, root)

    // 1. Find a module in everyday language and put its example into the open playbook.
    await page.getByTestId('row-neu.yml').click()
    await expect(page.locator('.monaco-editor')).toBeVisible()
    await page.getByTestId('nav-modules').click()
    const query = hasModel ? 'Datei auf Server kopieren' : 'copy'
    await page.getByTestId('modules-search').fill(query)
    const hit = page.getByTestId('module-hit-ansible.builtin.copy')
    // Reading all modules (and, with the model, working out their meaning) takes a while on a big installation.
    await expect(hit).toBeVisible({ timeout: 12 * 60_000 })
    if (hasModel) {
      await expect(page.getByTestId('modules-ai')).toHaveAttribute('data-state', 'ready', {
        timeout: 15 * 60_000,
      })
      await page.getByTestId('modules-search').fill(query)
      await expect(page.getByTestId('module-ai-ansible.builtin.copy')).toBeVisible({
        timeout: 30_000,
      })
    }
    await hit.click()
    await expect(page.getByTestId('module-title')).toHaveText('ansible.builtin.copy')
    await page.getByTestId('module-insert').click()
    await expect(page.locator('.monaco-editor .view-lines')).toContainText('ansible.builtin.copy:')
    await page.keyboard.press('ControlOrMeta+s')
    await expect
      .poll(async () =>
        (await readFile(join(root, 'neu.yml'), 'utf8')).includes('ansible.builtin.copy:'),
      )
      .toBe(true)
    // Valid for Ansible.
    execFileSync(
      'ansible-playbook',
      ['--syntax-check', '-i', 'localhost,', join(root, 'neu.yml')],
      {
        stdio: 'pipe',
      },
    )

    // 2. A template, rendered for a server.
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByTestId('palette-input').fill('templates motd.j2')
    await page.getByTestId('palette-item-file:templates/motd.j2').click()
    await expect(page.getByTestId('tab-templates/motd.j2')).toBeVisible()
    if ((await page.getByTestId('panel-open').count()) > 0)
      await page.getByTestId('panel-open').click()
    await page.getByTestId('panel-tab-preview').click()
    await expect(page.getByTestId('preview-host')).toBeVisible({ timeout: 120_000 })
    await page.getByTestId('preview-host').selectOption('g0-host-0')
    await page.getByTestId('preview-render').click()
    await expect(page.getByTestId('preview-output')).toContainText(
      'Welcome to g0-host-0 (value 2)',
      {
        timeout: 180_000,
      },
    )

    // 3. A run, with the template in it.
    await page.getByTestId('nav-run').click()
    await page.getByTestId('run-playbook').selectOption('motd.yml')
    await page.getByTestId('run-mode-run').check()
    page.once('dialog', (dialog) => void dialog.accept())
    await page.getByTestId('run-start').click()
    await expect(page.getByTestId('run-status')).toHaveAttribute('data-outcome', 'success', {
      timeout: 240_000,
    })
    expect(await readFile(join(root, 'motd-out.txt'), 'utf8')).toBe(
      'Welcome to g0-host-0 (value 2)\n',
    )

    // 4. Terminals on a server: the first from the inventory (the host key is asked once) ...
    await page.getByRole('button', { name: 'Inventar' }).click()
    await page.getByTestId('inv-host-servers-dev-box').click()
    await page.getByTestId('open-terminal').click()
    await page.getByTestId('host-key-accept').click()
    await expect(page.getByTestId('terminal-tab-dev-box').first()).toHaveAttribute(
      'data-state',
      'open',
    )
    await expect(page.getByTestId('terminal-view')).toContainText('welcome to the test server')
    // ... a second from the host explorer, a third from the command palette.
    await page.getByTestId('nav-variables').click()
    await page.getByTestId('variables-host').selectOption('dev-box')
    await page.getByTestId('variables-terminal').click()
    await expect(page.getByTestId('terminal-tab-dev-box')).toHaveCount(2)
    await page.getByTestId('terminal-connected').click()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByTestId('palette-input').fill('Terminal dev-box')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('terminal-tab-dev-box')).toHaveCount(3)
    await expect(page.getByTestId('terminal-connected')).toContainText('Verbindung')

    // 5. The load of the server: measured on request, drawn as a chart.
    await page.getByRole('button', { name: 'Inventar' }).click()
    await page.getByTestId('inv-host-servers-dev-box').click()
    await page.getByTestId('monitor-toggle').check()
    await page.getByTestId('monitor-now').click()
    await expect(page.getByTestId('chart-cpu-last')).toHaveText('13%', { timeout: 30_000 })
    await expect(page.getByTestId('chart-mem-last')).toHaveText('50%')
    await expect(page.getByTestId('chart-disk-last')).toHaveText('50%')

    // 6. Memory of all processes with everything loaded (M3-14.2): the model is in memory (the
    // process ends after 5 idle minutes, so it is asked once more), the language server runs (YAML
    // files are open), three terminals are connected, and the project has 300 hosts.
    if (hasModel) {
      const test1 = await page.evaluate(async () => {
        const r = await window.playwerk.ai.selfTest()
        return r.ok ? r.value.status : 'error'
      })
      expect(test1).toBe('ok')
    }
    const report = await measureAppMemory(app)
    const summary = report.processes
      .map((p) => `${p.name ?? p.type} ${Math.round(p.workingSetMb)}`)
      .join(', ')
    testInfo.annotations.push({
      type: 'memory-v03',
      description: `${report.totalMb} MB (model ${hasModel ? 'loaded' : 'not available'}): ${summary}`,
    })
    console.log(
      `MEMORY v0.3 (model ${hasModel ? 'loaded' : 'absent'}): ${report.totalMb} MB — ${summary}`,
    )
    // Linux counts shared pages once per process, so there the figure is only reported.
    if (process.platform === 'darwin') expect(report.totalMb).toBeLessThan(MEMORY_LIMIT_MB)
  } finally {
    await app.close()
    server.close()
  }
})
