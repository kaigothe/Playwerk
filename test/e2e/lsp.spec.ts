import { execSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { expect, openProject, test, launchApp } from './fixtures'
import { repoWith } from './git'
import { MEMORY_LIMIT_MB, MEMORY_WARN_MB, measureAppMemory } from './memory'

/** Counts CSP violations reported by the page itself. */
async function watchViolations(page: Page): Promise<() => Promise<unknown[]>> {
  await page.addInitScript(() => {
    ;(window as unknown as { __violations: unknown[] }).__violations = []
    document.addEventListener('securitypolicyviolation', (event) => {
      ;(window as unknown as { __violations: unknown[] }).__violations.push({
        directive: event.effectiveDirective,
        sample: event.sample,
      })
    })
  })
  return () => page.evaluate(() => (window as unknown as { __violations: unknown[] }).__violations)
}

/** One mistake: "mod" for "mode". Everything else in it is right, so the only finding is the one under test. */
const playbook = `- name: Language server test
  hosts: all
  gather_facts: false
  tasks:
    - name: Copy a file
      ansible.builtin.copy:
        src: a
        dest: /tmp/b
        mod: "0644"
`

/** A task that is not finished: a module name and nothing under it, for completion. */
const unfinished = `- name: Language server test
  hosts: all
  gather_facts: false
  tasks:
    - name: Copy a file
      ansible.builtin.copy:
        
`

async function projectWithPlaybook(text = playbook): Promise<string> {
  return repoWith({ 'playbooks/site.yml': text })
}

/** Opens the playbook and waits until the language server says it is ready. */
async function openPlaybook(page: Page, root: string): Promise<void> {
  await openProject(page, root)
  await page.getByTestId('row-playbooks').click()
  await page.getByTestId('row-playbooks/site.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()
}

const ready = (page: Page) =>
  expect(page.getByTestId('lsp-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 })
const hoverOver = async (page: Page, text: string) => {
  await page.locator('.monaco-editor .view-line', { hasText: text }).locator('span').first().hover()
}
const hoverWidget = (page: Page) => page.locator('.monaco-hover:not(.hidden)').first()

/** Memory of a process and everything below it, in MB (resident size; the server is no Electron process). */
function treeMemoryMb(rootPid: number): number {
  const rows = execSync('ps -axo pid=,ppid=,rss=')
    .toString()
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
  const children = new Map<number, number[]>()
  for (const [pid, ppid] of rows) children.set(ppid!, [...(children.get(ppid!) ?? []), pid!])
  const rss = new Map(rows.map(([pid, , kb]) => [pid!, kb!]))
  let total = 0
  const walk = (pid: number) => {
    total += rss.get(pid) ?? 0
    for (const child of children.get(pid) ?? []) walk(child)
  }
  walk(rootPid)
  return total / 1024
}

function serverPids(rootPid: number): number[] {
  const rows = execSync('ps -axo pid=,ppid=,command=').toString().trim().split('\n')
  const children = new Map<number, number[]>()
  const commands = new Map<number, string>()
  for (const row of rows) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(row)
    if (!match) continue
    children.set(Number(match[2]), [...(children.get(Number(match[2])) ?? []), Number(match[1])])
    commands.set(Number(match[1]), match[3]!)
  }
  const found: number[] = []
  const walk = (pid: number) => {
    for (const child of children.get(pid) ?? []) {
      if (commands.get(child)?.includes('ansible-language-server/dist/cli.cjs')) found.push(child)
      walk(child)
    }
  }
  walk(rootPid)
  return found
}

test('the language server starts by itself and says when it is ready', async ({ window: page }) => {
  const root = await projectWithPlaybook()
  await openPlaybook(page, root)
  await expect(page.getByTestId('lsp-status')).toBeVisible()
  await ready(page)
  await expect(page.getByTestId('lsp-status')).toContainText('bereit')
})

test('hover over a module shows its documentation', async ({ window: page }) => {
  test.setTimeout(150_000)
  const root = await projectWithPlaybook()
  await openPlaybook(page, root)
  await ready(page)

  // The first hover has to wait for `ansible-doc`, which is slow on a cold CI machine, and a hover
  // that found nothing is not asked again: hover anew until the documentation is there.
  await expect(async () => {
    await hoverOver(page, 'ansible.builtin.copy')
    await expect(hoverWidget(page)).toContainText('Copy files to remote locations', {
      timeout: 8_000,
    })
  }).toPass({ timeout: 90_000 })
  // The text is shown as Markdown, not as raw markup.
  await expect(hoverWidget(page)).not.toContainText('M(ansible.builtin.copy)')
})

test('a wrong parameter name is marked in the text and explained on hover', async ({
  window: page,
}) => {
  const root = await projectWithPlaybook()
  await openPlaybook(page, root)

  await expect(page.locator('.monaco-editor .squiggly-error').first()).toBeVisible({
    timeout: 60_000,
  })
  await expect(page.getByTestId('editor-problems')).toContainText(/\d+ Fehler/)

  // Hovering the parameter name shows what is wrong and what was probably meant.
  await hoverOver(page, 'mod:')
  await expect(hoverWidget(page)).toContainText(
    'Unknown parameter "mod" for ansible.builtin.copy',
    { timeout: 15_000 },
  )
  await expect(hoverWidget(page)).toContainText('Did you mean "mode"?')
})

test('the markers go away when the mistake is fixed', async ({ window: page }) => {
  const root = await projectWithPlaybook()
  await openPlaybook(page, root)
  await expect(page.locator('.monaco-editor .squiggly-error').first()).toBeVisible({
    timeout: 60_000,
  })

  // Make "mod" into "mode": click behind "mod" and type the missing letter.
  const line = page.locator('.monaco-editor .view-line', { hasText: 'mod:' })
  await line.click()
  await page.keyboard.press('Home')
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft') // before the closing quote
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('e')
  await expect(page.locator('.monaco-editor .squiggly-error')).toHaveCount(0, { timeout: 15_000 })
})

test('completion offers the parameters of a module', async ({ window: page }) => {
  const root = await projectWithPlaybook(unfinished)
  await openPlaybook(page, root)
  await ready(page)

  // Under "ansible.builtin.copy:", on the empty line, at the indent of a parameter.
  await page.locator('.monaco-editor .view-line', { hasText: 'ansible.builtin.copy:' }).click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  await page.keyboard.press('Control+Space')
  await expect(page.locator('.suggest-widget.visible')).toContainText('mode', { timeout: 20_000 })
  await expect(page.locator('.suggest-widget.visible')).toContainText('owner')
})

test('typing the start of a module name opens the suggestions without a shortcut', async ({
  window: page,
}) => {
  const root = await projectWithPlaybook(`- name: Typing test
  hosts: all
  gather_facts: false
  tasks:
    - name: Second task
      
`)
  await openPlaybook(page, root)
  await ready(page)

  // On the line under the task's name, at the indent of its keys.
  await page.locator('.monaco-editor .view-line', { hasText: 'Second task' }).click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  await page.keyboard.type('ansi')
  await expect(page.locator('.suggest-widget.visible')).toContainText('ansible.builtin', {
    timeout: 20_000,
  })
})

test('the first suggestions of a session come at once, not after the server has read the modules', async ({
  window: page,
}) => {
  const root = await projectWithPlaybook(`- name: Typing test
  hosts: all
  gather_facts: false
  tasks:
    - name: Second task
      
`)
  await openPlaybook(page, root)
  await ready(page)
  // Time for the warm-up question the app asks once the server is ready.
  await page.waitForTimeout(4000)

  await page.locator('.monaco-editor .view-line', { hasText: 'Second task' }).click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  const started = Date.now()
  await page.keyboard.type('a')
  await expect(page.locator('.suggest-widget.visible')).toContainText('ansible.builtin', {
    timeout: 15_000,
  })
  expect(Date.now() - started).toBeLessThan(1200)
})

test('Tab takes a module name one part at a time, Shift+Tab all of it', async ({
  window: page,
}) => {
  const root = await projectWithPlaybook(`- name: Typing test
  hosts: all
  gather_facts: false
  tasks:
    - name: Second task
      
`)
  await openPlaybook(page, root)
  await ready(page)

  await page.locator('.monaco-editor .view-line', { hasText: 'Second task' }).click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  // One letter is enough.
  await page.keyboard.type('a')
  const widget = page.locator('.suggest-widget.visible')
  const line = page.locator('.monaco-editor .view-line', { hasText: 'a' }).last()
  await expect(widget).toContainText('ansible.builtin', { timeout: 20_000 })

  await page.keyboard.press('Tab')
  await expect(line).toHaveText(/^\s*ansible\.$/)
  await expect(widget).toContainText('ansible.builtin', { timeout: 20_000 })
  await page.keyboard.press('Tab')
  await expect(line).toHaveText(/^\s*ansible\.builtin\.$/)
  await expect(widget).toBeVisible({ timeout: 20_000 })
  // The whole of the selected name.
  await page.keyboard.press('Shift+Tab')
  await expect(line).toHaveText(/^\s*ansible\.builtin\.\w+:?/)
})

test('inside {{ }} the variables the project defines are suggested', async ({ window: page }) => {
  const root = await repoWith({
    'playbooks/site.yml': `- name: Variables test
  hosts: all
  gather_facts: false
  tasks:
    - name: Say it
      ansible.builtin.debug:
        msg: "{{ "
`,
    'inventory/hosts.yml': 'all:\n  hosts:\n    web-1:\n',
    'inventory/group_vars/all.yml': 'zz_maintenance_window: "Sunday 04:00"\n',
  })
  await openPlaybook(page, root)
  await ready(page)

  await page.locator('.monaco-editor .view-line', { hasText: 'msg:' }).click()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft') // before the closing quote
  await page.keyboard.type('zz_main')
  await expect(page.locator('.suggest-widget.visible')).toContainText('zz_maintenance_window', {
    timeout: 20_000,
  })
})

test('no CSP violation, with the server, its hover, markers and completion', async ({
  window: page,
}) => {
  test.setTimeout(150_000)
  const violations = await watchViolations(page)
  const problems: string[] = []
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()))
  page.on('pageerror', (error) => problems.push(error.message))

  const root = await projectWithPlaybook()
  await openPlaybook(page, root)
  await ready(page)
  // The first hover waits for a cold `ansible-doc`; hover anew until the documentation is there.
  await expect(async () => {
    await hoverOver(page, 'ansible.builtin.copy')
    await expect(hoverWidget(page)).toContainText('Copy files', { timeout: 8_000 })
  }).toPass({ timeout: 90_000 })
  await hoverOver(page, 'mod:')
  await expect(hoverWidget(page)).toContainText('Unknown parameter', { timeout: 15_000 })
  await page.locator('.monaco-editor .view-line', { hasText: 'src: a' }).click()
  await page.keyboard.press('End')
  await page.keyboard.press('Control+Space')
  await expect(page.locator('.suggest-widget.visible')).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(500)
  await page.keyboard.press('Escape')

  expect(await violations()).toEqual([])
  expect(problems).toEqual([])
})

test('the app and the language server together stay within the RAM budget', async ({
  app,
  window: page,
}, testInfo) => {
  test.setTimeout(150_000)
  const root = await projectWithPlaybook()
  await openPlaybook(page, root)
  await ready(page)
  // The first hover waits for a cold `ansible-doc`; hover anew until the documentation is there.
  await expect(async () => {
    await hoverOver(page, 'ansible.builtin.copy')
    await expect(hoverWidget(page)).toContainText('Copy files', { timeout: 8_000 })
  }).toPass({ timeout: 90_000 })
  await page.waitForTimeout(2000) // let the start settle

  const pid = app.process().pid!
  const servers = serverPids(pid)
  expect(servers.length).toBeGreaterThan(0)

  // The same measure as the RAM test of M1-02 for the app's own processes, plus the server and
  // the tools it started (ansible-doc, ansible-lint), which are not Electron processes.
  const appMb = (await measureAppMemory(app)).totalMb
  const serverMb = Math.round(servers.reduce((sum, server) => sum + treeMemoryMb(server), 0))
  const total = appMb + serverMb
  console.log(`App ${appMb} MB + language server ${serverMb} MB = ${total} MB`)
  await testInfo.attach('memory-with-server.json', {
    body: JSON.stringify({ appMb, serverMb, total }, null, 2),
    contentType: 'application/json',
  })
  // The budget of M1-02: a warning above 600 MB, a failure above 1 GB. (Measured on the first run: 566 MB.)
  if (total > MEMORY_WARN_MB) {
    testInfo.annotations.push({
      type: 'warning',
      description: `App and language server use ${total} MB, above the ${MEMORY_WARN_MB} MB warning threshold`,
    })
  }
  expect(total).toBeLessThan(MEMORY_LIMIT_MB)
})

test('a server that crashes is started again, and works again', async ({ app, window: page }) => {
  const root = await projectWithPlaybook()
  await openPlaybook(page, root)
  await ready(page)

  const pid = app.process().pid!
  const [server] = serverPids(pid)
  expect(server).toBeGreaterThan(0)
  process.kill(-server!, 'SIGKILL') // the whole group, as a crash would

  await expect(page.getByTestId('lsp-status')).toHaveAttribute('data-state', /restarting|ready/, {
    timeout: 10_000,
  })
  await ready(page)
  expect(serverPids(pid)[0]).not.toBe(server)

  await hoverOver(page, 'ansible.builtin.copy')
  await expect(hoverWidget(page)).toContainText('Copy files', { timeout: 30_000 })
})

test("F12 on a role name opens the role's tasks file", async ({ window: page }) => {
  const root = await repoWith({
    'site.yml': '- hosts: all\n  roles:\n    - common\n',
    'roles/common/tasks/main.yml': '- name: A task\n  ansible.builtin.debug:\n    msg: hi\n',
  })
  await openProject(page, root)
  await page.getByTestId('row-site.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()
  await ready(page)

  await page
    .locator('.monaco-editor .view-line', { hasText: '- common' })
    .locator('span')
    .last()
    .click()
  await page.keyboard.press('F12')
  await expect(page.getByTestId('tab-roles/common/tasks/main.yml')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId('tab-roles/common/tasks/main.yml')).toHaveAttribute(
    'aria-selected',
    'true',
  )
  // Monaco renders spaces as non-breaking ones.
  await expect
    .poll(async () =>
      (await page.locator('.monaco-editor .view-lines').innerText()).replaceAll('\u00a0', ' '),
    )
    .toContain('A task')
})

test.describe('without a language server', () => {
  test('the app says so, and hover and the parameter check still work (from ansible-doc)', async ({
    userDataDir,
  }) => {
    const app = await launchApp(userDataDir, {
      PLAYWERK_TEST_LSP_ENTRY: '/definitely/not/a/server.cjs',
    })
    try {
      const page = await app.firstWindow()
      const root = await projectWithPlaybook()
      await openPlaybook(page, root)

      await expect(page.getByTestId('lsp-status')).toHaveAttribute('data-state', 'failed', {
        timeout: 30_000,
      })
      await expect(page.getByTestId('lsp-status')).toContainText('nicht verfügbar')

      // The check for parameter names does not need the server ...
      await expect(page.locator('.monaco-editor .squiggly-error').first()).toBeVisible({
        timeout: 30_000,
      })
      // ... and neither does the hover over a module.
      await hoverOver(page, 'ansible.builtin.copy')
      await expect(hoverWidget(page)).toContainText('Copy files to remote locations', {
        timeout: 30_000,
      })
    } finally {
      await app.close()
    }
  })
})
