import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, goToSettings, launchApp, test } from './fixtures'

test('the environment view lists every tool the bridge looks for', async ({ window }) => {
  await goToSettings(window, 'ansible')
  await expect(window.getByRole('heading', { name: 'Umgebung', exact: true })).toBeVisible()
  await expect(window.getByTestId('environment-summary')).toBeVisible()

  for (const tool of [
    'ansible',
    'ansible-playbook',
    'ansible-inventory',
    'ansible-doc',
    'ansible-vault',
    'ansible-lint',
    'git',
  ]) {
    await expect(window.getByTestId(`tool-${tool}`)).toBeVisible()
  }

  // git is part of every developer machine and of the CI images.
  await expect(window.getByTestId('tool-git')).toContainText('/git')
})

test.describe('without Ansible', () => {
  // The tools are looked up on an empty PATH, so the machine's own installation is invisible,
  // and the dialog is allowed to open by itself.
  test.use({})

  test('the install dialog opens by itself and can be dismissed', async ({ userDataDir }) => {
    const app = await launchApp(userDataDir, {
      PLAYWERK_TEST_NO_TOOLS: '1',
      PLAYWERK_TEST_NO_INSTALL_PROMPT: '0',
    })
    try {
      const window = await app.firstWindow()
      const dialog = window.getByTestId('install-dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('heading', { name: 'Ansible installieren' })).toBeVisible()

      // With nothing on PATH there is no way to install by itself: the dialog shows what to do.
      await expect(dialog.getByRole('button', { name: 'Installieren' })).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: 'Schließen' })).toBeVisible()

      await window.keyboard.press('Escape')
      await expect(dialog).toBeHidden()

      // It stays reachable from the environment view.
      await goToSettings(window, 'ansible')
      await expect(window.getByTestId('open-install')).toBeVisible()
      await window.getByTestId('open-install').click()
      await expect(dialog).toBeVisible()
    } finally {
      await app.close()
    }
  })
})

test.describe('installing', () => {
  /**
   * A stand-in for Python 3.12: answers the probe, "creates" a venv whose python is a copy of
   * itself, and prints a few lines for `pip install`. Nothing is installed for real.
   */
  async function fakeToolDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'playwerk-fakepy-'))
    const script = `#!/bin/sh
PATH=/bin:/usr/bin
case "$1" in
  -c) echo "3 12" ;;
  -m)
    if [ "$2" = venv ]; then
      mkdir -p "$3/bin" && cp "$0" "$3/bin/python"
      echo "created venv $3"
    else
      echo "Collecting ansible-core"; sleep 2; echo "Installing collected packages"
    fi ;;
esac
`
    await writeFile(join(dir, 'python3.12'), script, { mode: 0o755 })
    return dir
  }

  test('runs from the dialog, shows progress and ends with a result', async ({ userDataDir }) => {
    const app = await launchApp(userDataDir, {
      PLAYWERK_TEST_TOOL_PATH: await fakeToolDir(),
      PLAYWERK_TEST_NO_INSTALL_PROMPT: '0',
    })
    const window = await app.firstWindow()
    const problems: string[] = []
    window.on('pageerror', (error) => problems.push(`pageerror: ${error.stack}`))
    window.on('console', (message) => {
      if (message.type() === 'error') problems.push(`console: ${message.text()}`)
    })
    try {
      const dialog = window.getByTestId('install-dialog')
      await dialog.getByRole('button', { name: 'Installieren' }).click()

      await expect(dialog.getByTestId('install-busy')).toBeVisible()
      await expect(dialog.getByRole('log')).toContainText('Collecting ansible-core')
      // The page behind the dialog cannot be reached while it is open.
      await expect(window.locator('[inert]')).toHaveCount(1)

      // The fake Python installs no Ansible, so the final check fails: the dialog says so.
      await expect(dialog.getByTestId('install-outcome')).toContainText('noch nicht nutzbar', {
        timeout: 30_000,
      })
      await expect(dialog.getByRole('button', { name: 'Nochmal versuchen' })).toBeVisible()
      await expect(dialog.getByTestId('install-busy')).toHaveCount(0)
      // No crash, no CSP violation (Radix's modal mode would add an inline style).
      expect(problems).toEqual([])
    } finally {
      await app.close()
    }
  })
})

test('reloading the page works, which the crash screen relies on', async ({ window: page }) => {
  await expect(page.getByTestId('status-ansible')).toBeVisible()
  await page.evaluate(() => window.location.reload())
  await expect(page.getByRole('img', { name: 'Playwerk' })).toBeVisible()
  await expect(page.getByTestId('status-ansible')).toBeVisible()
  // The reload was not mistaken for a navigation away from the app.
  expect(page.url()).toMatch(/index\.html$/)
})

test('a tool that colours its version output is still recognised', async ({ userDataDir }) => {
  // ansible-lint colours its output when the environment forces colour; the version is hidden
  // between escape codes then.
  const dir = await mkdtemp(join(tmpdir(), 'playwerk-fakelint-'))
  await writeFile(
    join(dir, 'ansible-lint'),
    "#!/bin/sh\nprintf 'ansible-lint \\033[1;36m26.11.1\\033[0m using\\033[2m ansible-core:\\033[0m\\n'\n",
    { mode: 0o755 },
  )
  const app = await launchApp(userDataDir, { PLAYWERK_TEST_TOOL_PATH: dir })
  try {
    const page = await app.firstWindow()
    await goToSettings(page, 'ansible')
    const row = page.getByTestId('tool-ansible-lint')
    await expect(row).toContainText('26.11.1')
    await expect(row).not.toContainText('nicht lauffähig')
    await expect(page.getByTestId('detail-ansible-lint')).toHaveCount(0)
  } finally {
    await app.close()
  }
})
