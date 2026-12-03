import { join } from 'node:path'
import type { EnvironmentReport } from '@shared/bridge/environment'
import type { InstallEvent, InstallMethod, InstallPlan } from '@shared/bridge/install'
import { IpcFailure } from '../ipc/failure'
import type { Controller } from './controller'
import { detectEnvironment, findTool } from './detect'
import {
  chooseRepairPlan,
  choosePlan,
  gatherFacts,
  runInstall,
  type PlannedInstall,
} from './installer'
import { buildToolEnv } from './login-env'
import { execFile } from 'node:child_process'
import { LocalController } from './local-controller'
import { detectWsl, systemWslProbe } from './wsl-detect'
import { WslController } from './wsl-controller'
import { getSettings } from '../settings/service'
import { managedVenvDir, testToolPath } from './resources'

/**
 * The app's one controller, created on first use. Reading the login shell's environment takes
 * a moment, so it happens when a tool is first needed, not at startup.
 */
let controllerPromise: Promise<Controller> | undefined
let toolEnvPromise: Promise<Record<string, string>> | undefined

export function getToolEnv(): Promise<Record<string, string>> {
  // On Windows the tools run in WSL: they get the distribution's own environment, not Windows'.
  if (process.platform === 'win32') return Promise.resolve({})
  const testPath = testToolPath()
  toolEnvPromise ??= testPath ? Promise.resolve({ PATH: testPath }) : buildToolEnv()
  return toolEnvPromise
}

export function getController(): Promise<Controller> {
  controllerPromise ??=
    process.platform === 'win32'
      ? windowsController()
      : getToolEnv().then((env) => new LocalController(env))
  return controllerPromise
}

/**
 * Windows: Ansible runs in a WSL2 distribution (the default one with Ansible, else the first).
 * Without one there is no controller that could run anything; the "Environment" area then says
 * that nothing was found. Choosing the distribution in the settings is not built yet (M1-15 is a
 * spike, see DECISIONS.md).
 */
async function windowsController(): Promise<Controller> {
  const spawnBytes = (cmd: string, args: string[]) =>
    new Promise<Buffer | undefined>((resolve) => {
      execFile(cmd, args, { encoding: 'buffer', timeout: 30_000 }, (error, stdout) =>
        resolve(error ? undefined : stdout),
      )
    })
  const report = await detectWsl(systemWslProbe(spawnBytes))
  const chosen = report.status === 'ok' ? report.chosen : undefined
  return new WslController(chosen?.name ?? 'Ubuntu')
}

/** Forgets the cached environment, e.g. after the user installed Ansible. */
export function resetController(): void {
  controllerPromise = undefined
  toolEnvPromise = undefined
}

/** Folder of the tools in Playwerk's own venv; searched before PATH. */
function managedBinDir(): string {
  return join(managedVenvDir(), 'bin')
}

/** The "Umgebung" view re-checks every time it opens, so a fresh install is noticed. */
export async function detectToolEnvironment(): Promise<EnvironmentReport> {
  resetController()
  return detectEnvironment(await getController(), await detectOptions())
}

/** The folders to search: the user's own (settings) first, then Playwerk's venv. */
export async function detectOptions(): Promise<{ binDir: string; searchDirs: string[] }> {
  const custom = (await getSettings()).get().ansibleBinDir
  return { binDir: managedBinDir(), searchDirs: custom ? [custom] : [] }
}

/** What to do for a fresh installation, or (`repair`) for tools that are broken or too old. */
async function plan(controller: Controller, repair: boolean): Promise<PlannedInstall> {
  const facts = await gatherFacts(controller)
  if (!repair) return choosePlan(facts, managedVenvDir())
  const report = await detectEnvironment(controller, await detectOptions())
  return chooseRepairPlan(report, facts, managedVenvDir())
}

export async function planInstallation(repair = false): Promise<InstallPlan> {
  resetController()
  return (await plan(await getController(), repair)).plan
}

let installRunning = false

/**
 * Installs Ansible with `method`, which must be what the plan offers right now. Events go to
 * `onEvent`; the last one is always `done`. Only one installation runs at a time.
 */
export async function installEnvironment(
  method: InstallMethod,
  onEvent: (event: InstallEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  if (installRunning) throw new IpcFailure('unavailable', 'An installation is already running.')
  installRunning = true
  try {
    resetController()
    const controller = await getController()
    const planned = await plan(controller, method.startsWith('repair-'))
    if (planned.plan.method !== method) {
      throw new IpcFailure('invalid-input', 'The offered installation method has changed.')
    }
    await runInstall(controller, planned, {
      env: await getToolEnv(),
      venvDir: managedVenvDir(),
      signal,
      onEvent,
    })
  } finally {
    installRunning = false
    resetController()
  }
}

/** Where a tool is, by the same rules as the environment view. */
export async function locateTool(tool: string): Promise<string | undefined> {
  return findTool(await getController(), tool, await detectOptions())
}
