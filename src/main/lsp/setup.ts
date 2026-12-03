import type { Controller } from '../bridge/controller'
import { LanguageServerHost } from './host'
import { nodeServerSpawner } from './process'

export interface LanguageServerSetup {
  /** The server's program file. */
  entry: string
  /** The environment: the user's PATH, so the server finds ansible, ansible-doc and ansible-lint. */
  env: () => Promise<Readonly<Record<string, string>>>
  /** Where a tool is, or undefined. */
  locateTool: (tool: string) => Promise<string | undefined>
  controller: () => Promise<Controller>
}

/**
 * The settings the server asks its client for. Paths are the ones the app found, so the server
 * uses the same Ansible as the environment view shows (a venv, pipx) and not whichever is first on PATH.
 */
export function serverSettings(paths: {
  ansible?: string | undefined
  ansibleLint?: string | undefined
}) {
  return {
    ansible: { path: paths.ansible ?? 'ansible', useFullyQualifiedCollectionNames: true },
    ansibleLint: { enabled: true, path: paths.ansibleLint ?? 'ansible-lint', arguments: '' },
    validation: {
      enabled: true,
      lint: { enabled: true, path: paths.ansibleLint ?? 'ansible-lint', arguments: '' },
    },
    python: { interpreterPath: '', activationScript: '' },
    completion: { provideRedirectModules: true, provideModuleOptionAliases: true },
    executionEnvironment: { enabled: false },
    ansibleNavigator: { path: 'ansible-navigator' },
  }
}

export async function createLanguageServerHost(
  setup: LanguageServerSetup,
): Promise<LanguageServerHost> {
  const [env, ansible, ansibleLint] = await Promise.all([
    setup.env(),
    setup.locateTool('ansible'),
    setup.locateTool('ansible-lint'),
  ])
  const settings = serverSettings({ ansible, ansibleLint })
  return new LanguageServerHost({
    spawn: nodeServerSpawner(setup.entry, {
      // No colour codes in what the server reads from the tools.
      env: { ...env, NO_COLOR: '1', ANSIBLE_NOCOLOR: '1', ANSIBLE_FORCE_COLOR: '0' },
    }),
    settings: () => settings,
  })
}
