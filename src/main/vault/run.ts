import { runAnsible, type AnsibleRunOptions } from '../bridge/ansible-runner'
import type { Controller, RunResult } from '../bridge/controller'
import type { VaultService } from './service'

/**
 * The one way to run Ansible so that it can use the vault: every unlocked password is offered
 * to the run through a short-lived channel (see session.ts), and the channel is closed when the
 * run ends, however it ends. Callers of Ansible use this instead of `runAnsible`.
 */
export async function runAnsibleWithVault(
  vault: Pick<VaultService, 'session'>,
  controller: Controller,
  options: AnsibleRunOptions,
  baseEnv?: Readonly<Record<string, string>>,
): Promise<RunResult> {
  const session = await vault.session()
  try {
    return await runAnsible(
      controller,
      {
        ...options,
        // In front: the run's own arguments may end with `--` and the playbook, and what comes after that is no option.
        args: [...(session?.args ?? []), ...options.args],
        env: { ...options.env, ...session?.env },
      },
      baseEnv,
    )
  } finally {
    await session?.close()
  }
}
