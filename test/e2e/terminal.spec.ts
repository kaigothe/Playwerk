import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ssh2 from 'ssh2'
import { expect, launchApp, openProject, test } from './fixtures'
import { generateKey } from './ssh-keys'

/*
 * The terminal on a server, end to end: an SSH server inside the test (a tiny shell that echoes
 * what is typed) stands in for the machine; the app reads the inventory with Ansible, asks about
 * the new host key, opens the shell and shows the output. The app keeps known_hosts in a test
 * folder, never in the real ~/.ssh.
 */

const { Server, utils } = ssh2

const hasInventory = (() => {
  try {
    execFileSync('ansible-inventory', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()
test.skip(!hasInventory && !process.env['CI'], 'ansible-inventory is not installed')

const SAMPLE = [
  '##playwerk:uname',
  'Linux 6.12.43-amd64',
  '##playwerk:loadavg',
  '0.52 0.40 0.31 2/231 4567',
  '##playwerk:meminfo',
  'MemTotal: 4194304 kB',
  'MemAvailable: 2097152 kB',
  'SwapTotal: 1048576 kB',
  'SwapFree: 1048576 kB',
  '##playwerk:uptime',
  '302512.33 598871.10',
  '##playwerk:nproc',
  '4',
  '##playwerk:df',
  'Filesystem 1024-blocks Used Available Capacity Mounted on',
  '/dev/vda1 10485760 5242880 5242880 50% /',
  '',
].join('\n')

const PASSWORD = ['t', 'e', 's', 't', '-', 'pw'].join('')

function startShellServer(
  loginKey?: Buffer,
): Promise<{ server: InstanceType<typeof Server>; port: number }> {
  const key = (generateKey('ed25519') as unknown as { private: string }).private
  const server = new Server({ hostKeys: [key] }, (client) => {
    client.on('error', () => undefined)
    client.on('authentication', (ctx) =>
      ctx.method === 'password' && ctx.password === PASSWORD
        ? ctx.accept()
        : ctx.method === 'publickey' && loginKey && ctx.key.data.equals(loginKey)
          ? ctx.accept()
          : ctx.reject(['password', 'publickey']),
    )
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept()
        session.on('pty', (acceptPty) => acceptPty())
        session.on('window-change', (acceptWindow) => acceptWindow?.())
        session.on('exec', (acceptExec, _reject, info) => {
          const stream = acceptExec()
          if (info.command.includes('##playwerk:')) {
            // The system sample: a canned answer of a small Debian server.
            stream.write(SAMPLE)
            stream.exit(0)
            stream.end()
            return
          }
          stream.write('welcome to the test server\r\n')
          let line = ''
          stream.on('data', (chunk: Buffer) => {
            for (const char of chunk.toString('utf8')) {
              if (char === '\r' || char === '\n') {
                stream.write(`\r\nyou typed: ${line}\r\n`)
                line = ''
              } else {
                line += char
                stream.write(char)
              }
            }
          })
        })
      })
    })
  })
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, port: (server.address() as { port: number }).port }),
    ),
  )
}

async function terminalProject(port: number, authLines?: string[]): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'playwerk-e2e-terminal-'))
  await mkdir(join(root, '.playwerk'))
  await mkdir(join(root, 'inventory'))
  await writeFile(
    join(root, '.playwerk', 'project.json'),
    JSON.stringify({
      version: 1,
      inventory: 'inventory/hosts.yml',
      vaultIds: [],
      environments: [
        { name: 'dev', groups: ['dev'], color: 'green', protection: 'none' },
        { name: 'prod', groups: ['prod'], color: 'red', protection: 'high' },
      ],
    }),
  )
  await writeFile(join(root, 'ansible.cfg'), '[defaults]\ninventory = inventory/hosts.yml\n')
  await writeFile(
    join(root, 'inventory', 'hosts.yml'),
    [
      'all:',
      '  vars:',
      '    ansible_host: 127.0.0.1',
      `    ansible_port: ${port}`,
      '    ansible_user: tester',
      ...(authLines ?? [`    ansible_password: ${PASSWORD}`]),
      '  children:',
      '    dev:',
      '      hosts:',
      '        dev-box:',
      '    prod:',
      '      hosts:',
      '        prod-box:',
      '',
    ].join('\n'),
  )
  return root
}

test('opens a terminal on a server, with the host key asked once and the output shown', async ({
  userDataDir,
}) => {
  const { server, port } = await startShellServer()
  const sshDir = await mkdtemp(join(tmpdir(), 'playwerk-e2e-ssh-'))
  const app = await launchApp(userDataDir, { PLAYWERK_TEST_SSH_DIR: sshDir })
  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await openProject(page, await terminalProject(port))

    await page.getByRole('button', { name: 'Inventar' }).click()
    await page.getByTestId('inv-host-dev-dev-box').click()
    // The connection data say where each value comes from.
    await expect(page.getByTestId('ssh-connection')).toContainText(`127.0.0.1:${port}`)
    await expect(page.getByTestId('ssh-connection')).toContainText('Inventar')
    await expect(page.getByTestId('ssh-connection')).not.toContainText(PASSWORD)

    await page.getByTestId('open-terminal').click()
    await expect(page.getByTestId('host-key-dialog')).toBeVisible()
    await expect(page.getByTestId('host-key-fingerprint')).toContainText('SHA256:')
    await page.getByTestId('host-key-accept').click()

    const tab = page.getByTestId('terminal-tab-dev-box')
    await expect(tab).toHaveAttribute('data-state', 'open')
    await expect(page.getByTestId('terminal-frame')).toHaveAttribute('data-environment', 'dev')
    await expect(page.getByTestId('terminal-view')).toContainText('welcome to the test server')

    await page.locator('.xterm-helper-textarea').first().focus()
    await page.keyboard.type('echo hi')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('terminal-view')).toContainText('you typed: echo hi')

    await expect(page.getByTestId('terminal-connected')).toContainText('1 Verbindung')
    await page.getByTestId('terminal-disconnect').click()
    await expect(tab).toHaveAttribute('data-state', 'closed')
    await expect(page.getByTestId('terminal-connected')).toContainText('0 Verbindungen')

    // Reconnecting asks nothing more: the key is in known_hosts now.
    await page.getByTestId('terminal-reconnect').click()
    await expect(tab).toHaveAttribute('data-state', 'open')
    await expect(page.getByTestId('host-key-dialog')).toHaveCount(0)
  } finally {
    await app.close()
    server.close()
  }
})

test('a terminal opens from the host explorer and from the command palette, not only from the inventory', async ({
  userDataDir,
}) => {
  const { server, port } = await startShellServer()
  const sshDir = await mkdtemp(join(tmpdir(), 'playwerk-e2e-ssh-'))
  const app = await launchApp(userDataDir, { PLAYWERK_TEST_SSH_DIR: sshDir })
  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await openProject(page, await terminalProject(port))

    // From the host explorer (Variablen): the server chosen there.
    await page.getByTestId('nav-variables').click()
    await page.getByTestId('variables-host').selectOption('dev-box')
    await page.getByTestId('variables-terminal').click()
    await expect(page.getByTestId('host-key-dialog')).toBeVisible()
    await page.getByTestId('host-key-accept').click()
    await expect(page.getByTestId('terminal-tab-dev-box')).toHaveAttribute('data-state', 'open')
    await expect(page.getByTestId('terminal-view')).toContainText('welcome to the test server')

    // From the command palette: a second terminal on the same server. (In the terminal itself
    // Ctrl+K belongs to the shell, so the focus is taken out of it first.)
    await page.getByTestId('terminal-connected').click()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByTestId('palette-input').fill('Terminal dev-box')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('terminal-tab-dev-box')).toHaveCount(2)
  } finally {
    await app.close()
    server.close()
  }
})

test('a protected environment asks before a terminal opens', async ({ userDataDir }) => {
  const { server, port } = await startShellServer()
  const sshDir = await mkdtemp(join(tmpdir(), 'playwerk-e2e-ssh-'))
  const app = await launchApp(userDataDir, { PLAYWERK_TEST_SSH_DIR: sshDir })
  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await openProject(page, await terminalProject(port))
    await page.getByRole('button', { name: 'Inventar' }).click()
    await page.getByTestId('inv-host-prod-prod-box').click()
    await page.getByTestId('open-terminal').click()

    await expect(page.getByTestId('production-dialog')).toBeVisible()
    await expect(page.getByTestId('terminal-tab-prod-box')).toHaveCount(0)
    await page.getByTestId('production-dialog').getByRole('button', { name: 'Abbrechen' }).click()
    await expect(page.getByTestId('production-dialog')).toHaveCount(0)
    await expect(page.getByTestId('terminal-tab-prod-box')).toHaveCount(0)

    await page.getByRole('button', { name: 'Inventar' }).click()
    await page.getByTestId('open-terminal').click()
    await page.getByTestId('production-confirm').click()
    await expect(page.getByTestId('host-key-dialog')).toBeVisible()
    await expect(page.getByTestId('terminal-frame')).toHaveAttribute('data-environment', 'prod')
  } finally {
    await app.close()
    server.close()
  }
})

test('a recorded session is listed, plays back its commands and stays out of the project', async ({
  userDataDir,
}) => {
  const { server, port } = await startShellServer()
  const sshDir = await mkdtemp(join(tmpdir(), 'playwerk-e2e-ssh-'))
  const app = await launchApp(userDataDir, { PLAYWERK_TEST_SSH_DIR: sshDir })
  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    const root = await terminalProject(port)
    await openProject(page, root)
    await page.getByRole('button', { name: 'Inventar' }).click()
    await page.getByTestId('inv-host-dev-dev-box').click()

    // Recording is switched on in the terminal area before the terminal opens.
    await page.getByTestId('nav-terminal').click()
    await page.getByTestId('terminal-record-next').check()
    await page.getByRole('button', { name: 'Inventar' }).click()
    await page.getByTestId('open-terminal').click()
    await page.getByTestId('host-key-accept').click()
    const record = page.getByTestId('terminal-record')
    await expect(record).toHaveAttribute('data-recording', 'true')

    await page.locator('.xterm-helper-textarea').first().focus()
    await page.keyboard.type('uptime')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('terminal-view')).toContainText('you typed: uptime')
    await page.getByTestId('terminal-disconnect').click()

    await page.getByTestId('terminal-panel-recordings').click()
    await expect(page.getByTestId('recording-dev-box').first()).toBeVisible()
    await page.getByTestId('recording-open-dev-box').first().click()
    await page.getByTestId('recording-play').click()
    await expect(page.getByTestId('recording-screen')).toContainText('you typed: uptime', {
      timeout: 15_000,
    })

    // The file is in the app's data folder, nothing in the project.
    const { readdirSync } = await import('node:fs')
    const files = (dir: string): string[] =>
      readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.cast'))
    expect(files(join(userDataDir, 'recordings')).length).toBeGreaterThan(0)
    expect(files(root)).toEqual([])

    await page.getByTestId('recording-delete-dev-box').first().click()
    await expect(page.getByTestId('recordings-empty')).toBeVisible()
    expect(files(join(userDataDir, 'recordings'))).toEqual([])
  } finally {
    await app.close()
    server.close()
  }
})

test('asks for the passphrase of a key file, again when it is wrong, then opens the shell', async ({
  userDataDir,
}) => {
  const passphrase = ['k', 'e', 'y', '-', 'p', 'h', 'r', 'a', 's', 'e'].join('')
  const login = generateKey('ed25519', {
    passphrase,
    cipher: 'aes256-ctr',
    rounds: 16,
  }) as unknown as { private: string; public: string }
  const blob = Buffer.from(
    (utils.parseKey(login.public) as { getPublicSSH(): Buffer }).getPublicSSH(),
  )
  const keyDir = await mkdtemp(join(tmpdir(), 'playwerk-e2e-key-'))
  const keyFile = join(keyDir, 'id_test')
  await writeFile(keyFile, login.private, { mode: 0o600 })

  const { server, port } = await startShellServer(blob)
  const sshDir = await mkdtemp(join(tmpdir(), 'playwerk-e2e-ssh-'))
  const app = await launchApp(userDataDir, { PLAYWERK_TEST_SSH_DIR: sshDir })
  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await openProject(
      page,
      await terminalProject(port, [`    ansible_ssh_private_key_file: ${keyFile}`]),
    )
    await page.getByRole('button', { name: 'Inventar' }).click()
    await page.getByTestId('inv-host-dev-dev-box').click()
    await page.getByTestId('open-terminal').click()

    // The key is read before the connection is made, so its passphrase comes first, then the host key.
    await expect(page.getByTestId('passphrase-dialog')).toBeVisible()
    await expect(page.getByTestId('passphrase-retry')).toHaveCount(0)
    await page.getByTestId('passphrase-input').fill('wrong')
    await page.getByTestId('passphrase-submit').click()
    await expect(page.getByTestId('passphrase-retry')).toBeVisible()
    await page.getByTestId('passphrase-input').fill(passphrase)
    await page.getByTestId('passphrase-submit').click()
    await page.getByTestId('host-key-accept').click()

    await expect(page.getByTestId('terminal-tab-dev-box')).toHaveAttribute('data-state', 'open')
    await expect(page.getByTestId('terminal-view')).toContainText('welcome to the test server')
  } finally {
    await app.close()
    server.close()
  }
})

test('the status bar shows the connections and can end one or all of them', async ({
  userDataDir,
}) => {
  const { server, port } = await startShellServer()
  const sshDir = await mkdtemp(join(tmpdir(), 'playwerk-e2e-ssh-'))
  const app = await launchApp(userDataDir, { PLAYWERK_TEST_SSH_DIR: sshDir })
  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await openProject(page, await terminalProject(port))
    await expect(page.getByTestId('status-connections')).toHaveCount(0)

    await page.getByRole('button', { name: 'Inventar' }).click()
    await page.getByTestId('inv-host-dev-dev-box').click()
    await page.getByTestId('open-terminal').click()
    await page.getByTestId('host-key-accept').click()
    await expect(page.getByTestId('terminal-tab-dev-box')).toHaveAttribute('data-state', 'open')

    // The count shows up by itself, in any area of the app.
    await page.getByTestId('nav-project').click()
    await expect(page.getByTestId('status-connections-toggle')).toContainText('1 Verbindung')
    await page.getByTestId('status-connections-toggle').click()
    await page.getByTestId('status-disconnect-dev-box').click()
    await expect(page.getByTestId('status-connections')).toHaveCount(0)

    // The terminal noticed that its connection ended.
    await page.getByTestId('nav-terminal').click()
    await expect(page.getByTestId('terminal-tab-dev-box')).toHaveAttribute('data-state', 'closed')

    // The application menu has a Terminal menu with the same entries.
    const items = await app.evaluate(({ Menu }) => {
      const menu = Menu.getApplicationMenu()?.items.find((item) => item.label === 'Terminal')
      return menu?.submenu?.items.map((item) => ({ label: item.label, enabled: item.enabled }))
    })
    expect(items?.at(-1)).toEqual({ label: 'Alle Verbindungen trennen', enabled: false })
  } finally {
    await app.close()
    server.close()
  }
})

test('shows the current values of a server in its detail, over SSH', async ({ userDataDir }) => {
  const { server, port } = await startShellServer()
  const sshDir = await mkdtemp(join(tmpdir(), 'playwerk-e2e-ssh-'))
  const app = await launchApp(userDataDir, { PLAYWERK_TEST_SSH_DIR: sshDir })
  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await openProject(page, await terminalProject(port))
    await page.getByRole('button', { name: 'Inventar' }).click()
    await page.getByTestId('inv-host-dev-dev-box').click()

    // A server whose key was never confirmed says so instead of connecting.
    await page.getByTestId('system-load-button').click()
    await expect(page.getByTestId('system-error')).toContainText('Open a terminal', {
      timeout: 30_000,
    })

    // After one terminal (which asks about the key), the values are read.
    await page.getByTestId('open-terminal').click()
    await page.getByTestId('host-key-accept').click()
    await expect(page.getByTestId('terminal-tab-dev-box')).toHaveAttribute('data-state', 'open')
    await page.getByRole('button', { name: 'Inventar' }).click()
    await page.getByTestId('inv-host-dev-dev-box').click()
    await page.getByTestId('system-load-button').click()
    await expect(page.getByTestId('system-load')).toContainText('0.52 · 0.40 · 0.31', {
      timeout: 30_000,
    })
    await expect(page.getByTestId('system-uptime')).toContainText('3 T 12 Std')
    await expect(page.getByTestId('system-disks')).toContainText('50%')
    await expect(page.getByTestId('system-current')).toContainText('2.0 GB / 4.0 GB')
  } finally {
    await app.close()
    server.close()
  }
})

test('measures a server on request and shows its history, choosing it in project.json', async ({
  userDataDir,
}) => {
  const { server, port } = await startShellServer()
  const sshDir = await mkdtemp(join(tmpdir(), 'playwerk-e2e-ssh-'))
  const app = await launchApp(userDataDir, { PLAYWERK_TEST_SSH_DIR: sshDir })
  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    const root = await terminalProject(port)
    await openProject(page, root)
    await page.getByRole('button', { name: 'Inventar' }).click()
    await page.getByTestId('inv-host-dev-dev-box').click()

    // The key has to be confirmed once, in a terminal.
    await page.getByTestId('open-terminal').click()
    await page.getByTestId('host-key-accept').click()
    await expect(page.getByTestId('terminal-tab-dev-box')).toHaveAttribute('data-state', 'open')
    await page.getByRole('button', { name: 'Inventar' }).click()
    await page.getByTestId('inv-host-dev-dev-box').click()

    await expect(page.getByTestId('monitor-charts')).toHaveCount(0)
    await page.getByTestId('monitor-toggle').check()
    await expect(page.getByTestId('monitor-empty')).toBeVisible()
    await page.getByTestId('monitor-now').click()

    // load 0.52 on 4 cores = 13 %, memory 50 %, disk 50 %.
    await expect(page.getByTestId('chart-cpu-last')).toHaveText('13%', { timeout: 30_000 })
    await expect(page.getByTestId('chart-mem-last')).toHaveText('50%')
    await expect(page.getByTestId('chart-disk-last')).toHaveText('50%')

    // The choice is in the project file; the rest of it stays.
    const { readFile } = await import('node:fs/promises')
    const config = JSON.parse(await readFile(join(root, '.playwerk', 'project.json'), 'utf8'))
    expect(config.monitoredHosts).toEqual(['dev-box'])
    expect(config.environments).toHaveLength(2)

    await page.getByTestId('monitor-toggle').uncheck()
    await expect(page.getByTestId('monitor-now')).toHaveCount(0)
  } finally {
    await app.close()
    server.close()
  }
})
