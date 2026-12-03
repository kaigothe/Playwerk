import { join } from 'node:path'
import { app } from 'electron'

/**
 * Folder with the Ansible files that ship with the app (callback plugin). Packaged builds copy
 * `resources/ansible` next to the app archive (extraResources in electron-builder.yml); in
 * development it is read from the repository.
 */
export function ansibleResourcesDir(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'ansible')
    : join(app.getAppPath(), 'resources/ansible')
}

export function callbackPluginsDir(): string {
  return join(ansibleResourcesDir(), 'callback_plugins')
}

/** Private virtual environment that Playwerk installs Ansible into (see installer.ts). */
export function managedVenvDir(): string {
  return join(app.getPath('userData'), 'ansible-venv')
}

/**
 * Test hook (never in packaged builds): the tools are looked up on this PATH only, so the
 * machine's own Ansible, Python and Homebrew are invisible. `PLAYWERK_TEST_NO_TOOLS=1` means an
 * empty PATH.
 */
export function testToolPath(): string | undefined {
  if (app.isPackaged) return undefined
  if (process.env['PLAYWERK_TEST_NO_TOOLS'] === '1') return '/nonexistent'
  return process.env['PLAYWERK_TEST_TOOL_PATH']
}

/** Test hook (never in packaged builds): do not open the install dialog by itself. */
export function isInstallPromptSuppressed(): boolean {
  return !app.isPackaged && process.env['PLAYWERK_TEST_NO_INSTALL_PROMPT'] === '1'
}
