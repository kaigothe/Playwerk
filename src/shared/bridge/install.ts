import type { EnvironmentReport } from './environment'

/*
 * Installing Ansible from the app. The renderer only ever sees a description of the plan and
 * asks for it by method name; the commands themselves are fixed in the main process.
 */

/** Ways the app can install Ansible itself. `manual` means: the user has to do it. */
export const installMethods = [
  'homebrew',
  'venv',
  'venv-with-prerequisites',
  /** Reinstalls broken or upgrades outdated Homebrew formulae. */
  'repair-homebrew',
  /** Rebuilds Playwerk's own venv from scratch. */
  'repair-venv',
] as const
export type InstallMethod = (typeof installMethods)[number]

export type ManualReason =
  /** macOS without Homebrew and without a Python new enough for ansible-core. */
  | 'install-homebrew'
  /** Linux without a usable Python and no way to ask for administrator rights. */
  | 'install-python'
  | 'unsupported-platform'
  /** Broken tool that Playwerk did not install (pipx, system package, ...) or cannot rebuild. */
  | 'repair-unsupported'

export interface InstallStepInfo {
  /** The command as it will run, for display. */
  command: string
  /** The system asks the user for an administrator password before this step. */
  privileged: boolean
}

export type InstallPlan =
  | { method: InstallMethod; steps: InstallStepInfo[]; needsAdmin: boolean }
  | {
      method: 'manual'
      reason: ManualReason
      /** What the user can run themselves, when there is a sensible command. */
      command?: string
    }

export type InstallOutcome =
  | 'success'
  /** All steps ran, but the tools are still missing or too old afterwards. */
  | 'verification-failed'
  | 'failed'
  | 'cancelled'
  /** The user dismissed or failed the system's password dialog. */
  | 'admin-denied'

export type InstallEvent =
  | { type: 'step'; index: number; total: number; command: string; privileged: boolean }
  /** All steps ran; the installation is being checked. */
  | { type: 'verifying' }
  | { type: 'log'; stream: 'stdout' | 'stderr'; line: string }
  | { type: 'done'; outcome: InstallOutcome; report?: EnvironmentReport }
