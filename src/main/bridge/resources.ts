import { join, sep } from 'node:path'
import { app, safeStorage } from 'electron'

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

/** The example project that ships with the app (the learning tours use it). */
export function exampleProjectDir(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'example-project')
    : join(app.getAppPath(), 'resources/example-project')
}

/** Where the example project is copied to: the documents folder (tests: a folder of their own). */
export function exampleParentDir(): string {
  const test = process.env['PLAYWERK_TEST_EXAMPLE_PARENT']
  if (!app.isPackaged && test) return test
  return app.getPath('documents')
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

/**
 * The Ansible language server's program file. It runs as a separate Node process, which cannot read
 * from inside the app archive when started this way, so in the packaged app it is taken from the
 * unpacked copy (`asarUnpack` in electron-builder.yml).
 */
export function languageServerEntry(): string {
  // Test hook (never in packaged builds): another program in place of the server, for example
  // one that does not exist, to see how the app copes without it.
  const override = process.env['PLAYWERK_TEST_LSP_ENTRY']
  if (!app.isPackaged && override) return override
  const entry = join(app.getAppPath(), 'node_modules/@ansible/ansible-language-server/dist/cli.cjs')
  return app.isPackaged ? entry.replace(`app.asar${sep}`, `app.asar.unpacked${sep}`) : entry
}

/** Folder with the command line's launcher. */
export function cliLauncherPath(): string {
  return join(app.getPath('userData'), 'bin', 'playwerk')
}

/** The command line's JavaScript, next to the app's own. */
export function cliEntry(): string {
  return join(app.getAppPath(), 'out', 'main', 'cli.js')
}

/** The program Ansible runs to get a vault password (see main/vault/session.ts). */
export function vaultClientProgram(): string {
  return join(ansibleResourcesDir(), 'vault-client.py')
}

/**
 * Test hook (never in packaged builds): a stand-in for the system's keychain, so that tests on any
 * system can check what is kept between runs. It is no protection at all.
 */
export function keychainForTests(): typeof safeStorage | undefined {
  if (app.isPackaged || process.env['PLAYWERK_TEST_FAKE_KEYCHAIN'] !== '1') return undefined
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain: string) => Buffer.from(`FAKE:${Buffer.from(plain).toString('hex')}`),
    decryptString: (data: Buffer) =>
      Buffer.from(data.toString().replace('FAKE:', ''), 'hex').toString(),
  } as unknown as typeof safeStorage
}

/** The real keychain, or the test stand-in. */
export function keychain(): typeof safeStorage {
  return keychainForTests() ?? safeStorage
}
