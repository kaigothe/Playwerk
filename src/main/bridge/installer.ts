import { basename, join } from 'node:path'
import {
  MIN_ANSIBLE_CORE,
  type EnvironmentReport,
  type ToolName,
  type ToolReport,
} from '@shared/bridge/environment'
import type {
  InstallEvent,
  InstallMethod,
  InstallOutcome,
  InstallPlan,
  ManualReason,
} from '@shared/bridge/install'
import type { Controller } from './controller'
import { detectEnvironment } from './detect'
import { createLineSplitter } from './lines'

/*
 * Installs Ansible for the user. Three ways, chosen by what the machine offers:
 *
 *  - homebrew:  `brew install ansible ansible-lint` (macOS). Needs no password.
 *  - venv:      a private virtual environment in the app's data folder, with ansible-core
 *               from PyPI. Needs Python 3.10+ with the venv module. No password.
 *  - venv-with-prerequisites (Linux): first the system package manager installs Python and
 *               its venv module, through the system's own password dialog (`pkexec`); then
 *               the same venv as above. Distribution packages of Ansible itself are often
 *               older than MIN_ANSIBLE_CORE, which is why only the prerequisites come from there.
 *
 * Playwerk never asks for or sees a password: `pkexec` shows the operating system's dialog.
 * Commands and package names are fixed here; the renderer can only pick a method by name.
 */

/** Python the venv way needs: ansible-core 2.17 does not run on older ones. */
export const MIN_PYTHON = { major: 3, minor: 10 }

const PYTHON_CANDIDATES = ['python3.13', 'python3.12', 'python3.11', 'python3.10', 'python3']
const PACKAGE_MANAGERS = ['apt-get', 'dnf', 'pacman', 'zypper'] as const
export type PackageManager = (typeof PACKAGE_MANAGERS)[number]

/** `pkexec` answers 126 when the dialog was dismissed and 127 when authorisation failed. */
const PKEXEC_DENIED = [126, 127]

const HOMEBREW_INSTALL_COMMAND =
  '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'

export interface PythonInfo {
  path: string
  major: number
  minor: number
  /** `import venv, ensurepip` works. Debian and Ubuntu ship that module in a separate package. */
  venvOk: boolean
}

/** What the machine offers; collected once, then the plan is a pure function of it. */
export interface InstallFacts {
  platform: NodeJS.Platform
  brew?: string
  pkexec?: string
  packageManager?: PackageManager
  pythons: PythonInfo[]
}

export interface InstallStep {
  cmd: string
  args: string[]
  privileged: boolean
  env?: Record<string, string>
}

export interface PlannedInstall {
  plan: InstallPlan
  steps: InstallStep[]
}

/* ---------- Facts ---------- */

async function probePython(controller: Controller, path: string): Promise<PythonInfo | undefined> {
  try {
    const result = await controller.run(
      path,
      ['-c', 'import sys; print(sys.version_info[0], sys.version_info[1]); import venv, ensurepip'],
      { timeoutMs: 15_000, maxCapturedBytes: 16 * 1024 },
    )
    const match = /^(\d+) (\d+)/.exec(result.stdout)
    if (!match) return undefined
    return {
      path,
      major: Number(match[1]),
      minor: Number(match[2]),
      venvOk: result.exitCode === 0,
    }
  } catch {
    return undefined
  }
}

export async function gatherFacts(
  controller: Controller,
  platform: NodeJS.Platform = process.platform,
): Promise<InstallFacts> {
  const [brew, pkexec, managers, pythons] = await Promise.all([
    platform === 'darwin' ? controller.which('brew') : undefined,
    platform === 'linux' ? controller.which('pkexec') : undefined,
    platform === 'linux'
      ? Promise.all(
          PACKAGE_MANAGERS.map(async (name) => [name, await controller.which(name)] as const),
        )
      : [],
    Promise.all(
      PYTHON_CANDIDATES.map(async (name) => {
        const path = await controller.which(name)
        return path ? probePython(controller, path) : undefined
      }),
    ),
  ])

  const packageManager = managers.find(([, path]) => path !== undefined)?.[0]
  return {
    platform,
    ...(brew && { brew }),
    ...(pkexec && { pkexec }),
    ...(packageManager && { packageManager }),
    pythons: pythons.filter((python): python is PythonInfo => python !== undefined),
  }
}

/* ---------- Plan ---------- */

function atLeastMinPython(python: PythonInfo): boolean {
  return (
    python.major > MIN_PYTHON.major ||
    (python.major === MIN_PYTHON.major && python.minor >= MIN_PYTHON.minor)
  )
}

/** The newest Python that can build the venv, or undefined. */
function pickPython(facts: InstallFacts): PythonInfo | undefined {
  return facts.pythons
    .filter((python) => atLeastMinPython(python) && python.venvOk)
    .sort((a, b) => b.major - a.major || b.minor - a.minor)[0]
}

/** Prerequisites per package manager: Python with venv and pip. */
function prerequisiteCommand(manager: PackageManager): string[] {
  switch (manager) {
    case 'apt-get':
      return ['apt-get', 'install', '-y', 'python3', 'python3-venv', 'python3-pip']
    case 'dnf':
      return ['dnf', 'install', '-y', 'python3', 'python3-pip']
    case 'pacman':
      return ['pacman', '-S', '--noconfirm', 'python', 'python-pip']
    case 'zypper':
      return ['zypper', '--non-interactive', 'install', 'python3', 'python3-pip']
  }
}

/** The same, for the user to run in their own terminal. */
function manualPrerequisiteCommand(manager: PackageManager): string {
  const [name, ...rest] = prerequisiteCommand(manager)
  return `sudo ${name === 'apt-get' ? 'apt' : name} ${rest.filter((part) => part !== '-y' && part !== '--noconfirm' && part !== '--non-interactive').join(' ')}`
}

const pipSpec = `ansible-core>=${MIN_ANSIBLE_CORE}`

function venvSteps(
  python: string,
  venvDir: string,
  options: { clear?: boolean } = {},
): InstallStep[] {
  return [
    // `--clear` empties the folder first; it is Playwerk's own, nothing else lives there.
    {
      cmd: python,
      args: ['-m', 'venv', ...(options.clear ? ['--clear'] : []), venvDir],
      privileged: false,
    },
    {
      cmd: join(venvDir, 'bin', 'python'),
      args: ['-m', 'pip', 'install', '--disable-pip-version-check', pipSpec, 'ansible-lint'],
      privileged: false,
    },
  ]
}

function quote(part: string): string {
  return /^[\w@%+=:,./-]+$/.test(part) ? part : `'${part.replaceAll("'", `'\\''`)}'`
}

/** The command as shown to the user: program by name, arguments in full, quoted where needed. */
export function displayCommand(step: InstallStep): string {
  return [basename(step.cmd), ...step.args].map(quote).join(' ')
}

function install(method: InstallMethod, steps: InstallStep[]): PlannedInstall {
  return {
    plan: {
      method,
      steps: steps.map((step) => ({ command: displayCommand(step), privileged: step.privileged })),
      needsAdmin: steps.some((step) => step.privileged),
    },
    steps,
  }
}

function manual(reason: ManualReason, command?: string): PlannedInstall {
  return { plan: { method: 'manual', reason, ...(command && { command }) }, steps: [] }
}

function brewStep(brew: string, args: string[]): InstallStep {
  return {
    cmd: brew,
    args,
    privileged: false,
    env: { HOMEBREW_NO_ENV_HINTS: '1', HOMEBREW_NO_INSTALL_CLEANUP: '1' },
  }
}

/** Chooses the way to install Ansible from what the machine offers. Pure. */
export function choosePlan(facts: InstallFacts, venvDir: string): PlannedInstall {
  if (facts.platform === 'darwin') {
    if (facts.brew) {
      return install('homebrew', [brewStep(facts.brew, ['install', 'ansible', 'ansible-lint'])])
    }
    const python = pickPython(facts)
    if (python) return install('venv', venvSteps(python.path, venvDir))
    return manual('install-homebrew', HOMEBREW_INSTALL_COMMAND)
  }

  if (facts.platform === 'linux') {
    const python = pickPython(facts)
    if (python) return install('venv', venvSteps(python.path, venvDir))

    const manager = facts.packageManager
    if (!manager) return manual('install-python')
    if (!facts.pkexec) return manual('install-python', manualPrerequisiteCommand(manager))

    // The prerequisites install `python3`; its path is known only afterwards, so the venv is
    // built with the `python3` the system puts on PATH.
    const [name, ...args] = prerequisiteCommand(manager)
    return install('venv-with-prerequisites', [
      {
        cmd: facts.pkexec,
        args: ['env', 'DEBIAN_FRONTEND=noninteractive', name!, ...args],
        privileged: true,
      },
      ...venvSteps('python3', venvDir),
    ])
  }

  return manual('unsupported-platform')
}

/** The Homebrew formula a tool belongs to; Git is not ours to repair. */
function formulaOf(tool: ToolName): string | undefined {
  if (tool === 'git') return undefined
  return tool === 'ansible-lint' ? 'ansible-lint' : 'ansible'
}

function formulas(tools: ToolReport[]): string[] {
  return [...new Set(tools.map((tool) => formulaOf(tool.name)).filter((f) => f !== undefined))]
}

/**
 * Plan for tools that are there but broken or too old. What works depends on where a tool
 * comes from: Homebrew formulae are reinstalled (broken) or upgraded (outdated); Playwerk's own
 * venv is rebuilt. Tools from anywhere else (pipx, a system package) are not touched, because
 * Playwerk cannot know how they were installed. Pure.
 */
export function chooseRepairPlan(
  report: EnvironmentReport,
  facts: InstallFacts,
  venvDir: string,
): PlannedInstall {
  const sick = report.tools.filter((tool) => tool.state === 'broken' || tool.state === 'outdated')
  const homebrew = sick.filter((tool) => tool.origin === 'homebrew')
  const managed = sick.filter((tool) => tool.origin === 'managed')
  const steps: InstallStep[] = []
  let method: InstallMethod | undefined

  const reinstall = formulas(homebrew.filter((tool) => tool.state === 'broken'))
  const upgrade = formulas(homebrew.filter((tool) => tool.state === 'outdated')).filter(
    (formula) => !reinstall.includes(formula),
  )
  if (reinstall.length > 0 || upgrade.length > 0) {
    if (!facts.brew) return manual('repair-unsupported')
    if (reinstall.length > 0) steps.push(brewStep(facts.brew, ['reinstall', ...reinstall]))
    if (upgrade.length > 0) steps.push(brewStep(facts.brew, ['upgrade', ...upgrade]))
    method = 'repair-homebrew'
  }

  if (managed.length > 0) {
    const python = pickPython(facts)
    if (!python) return manual('repair-unsupported')
    steps.push(...venvSteps(python.path, venvDir, { clear: true }))
    method ??= 'repair-venv'
  }

  return method ? install(method, steps) : manual('repair-unsupported')
}

/* ---------- Run ---------- */

export interface RunInstallOptions {
  /** Environment for the commands; needs the user's PATH. */
  env: Readonly<Record<string, string>>
  /** Where the venv lives; the final check also looks there. */
  venvDir: string
  signal?: AbortSignal
  onEvent: (event: InstallEvent) => void
  /** Per step. Default 15 minutes. */
  stepTimeoutMs?: number
}

/**
 * Runs the steps of a plan one after the other and reports as events. Always ends with exactly
 * one `done` event; never throws.
 */
export async function runInstall(
  controller: Controller,
  planned: PlannedInstall,
  options: RunInstallOptions,
): Promise<void> {
  const { onEvent } = options
  const done = (outcome: InstallOutcome, report?: EnvironmentReport) =>
    onEvent({ type: 'done', outcome, ...(report && { report }) })

  const total = planned.steps.length
  for (const [index, step] of planned.steps.entries()) {
    onEvent({
      type: 'step',
      index,
      total,
      command: displayCommand(step),
      privileged: step.privileged,
    })

    const stdout = createLineSplitter((line) => onEvent({ type: 'log', stream: 'stdout', line }))
    const stderr = createLineSplitter((line) => onEvent({ type: 'log', stream: 'stderr', line }))

    let result
    try {
      result = await controller.run(step.cmd, step.args, {
        env: {
          ...options.env,
          PIP_DISABLE_PIP_VERSION_CHECK: '1',
          PYTHONUNBUFFERED: '1',
          ...step.env,
        },
        timeoutMs: options.stepTimeoutMs ?? 15 * 60_000,
        capture: false,
        ...(options.signal && { signal: options.signal }),
        onStdout: (chunk) => stdout.push(chunk),
        onStderr: (chunk) => stderr.push(chunk),
      })
    } catch (error) {
      onEvent({
        type: 'log',
        stream: 'stderr',
        line: error instanceof Error ? error.message : String(error),
      })
      done('failed')
      return
    } finally {
      stdout.end()
      stderr.end()
    }

    if (result.aborted) return done('cancelled')
    if (result.timedOut) {
      onEvent({ type: 'log', stream: 'stderr', line: 'The step took too long and was stopped.' })
      return done('failed')
    }
    if (step.privileged && result.exitCode !== null && PKEXEC_DENIED.includes(result.exitCode)) {
      return done('admin-denied')
    }
    if (result.exitCode !== 0) return done('failed')
  }

  onEvent({ type: 'verifying' })
  const report = await detectEnvironment(controller, { binDir: join(options.venvDir, 'bin') })
  done(report.ready ? 'success' : 'verification-failed', report)
}
