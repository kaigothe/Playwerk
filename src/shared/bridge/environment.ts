/** Tools the bridge looks for. `ansible` itself is needed for ad-hoc commands. */
export const toolNames = [
  'ansible',
  'ansible-playbook',
  'ansible-inventory',
  'ansible-doc',
  'ansible-vault',
  'ansible-lint',
  'git',
] as const
export type ToolName = (typeof toolNames)[number]

/** Tools without which Playwerk cannot do its job. ansible-lint and git degrade single features. */
export const requiredTools: readonly ToolName[] = [
  'ansible',
  'ansible-playbook',
  'ansible-inventory',
  'ansible-doc',
  'ansible-vault',
]

/**
 * Oldest ansible-core that Playwerk supports. The callback plugin and the commands the bridge
 * calls only need what every supported release has; the limit follows the releases that still
 * get security fixes.
 */
export const MIN_ANSIBLE_CORE = '2.17'

export type ToolState =
  /** Found and, where a minimum applies, recent enough. */
  | 'ok'
  | 'missing'
  /** Found, but older than the minimum. */
  | 'outdated'
  /** Found, but `--version` failed or printed something unexpected. */
  | 'broken'

/** Where a tool comes from; decides how it can be repaired. */
export type ToolOrigin = 'homebrew' | 'managed' | 'other'

export interface ToolReport {
  name: ToolName
  state: ToolState
  /** Absolute path of the executable, when found. */
  path?: string
  version?: string
  /** Homebrew, Playwerk's own venv, or anything else (pipx, a system package, ...). */
  origin?: ToolOrigin
  /** Why a tool is `broken`, as a short technical text (exit code, timeout, first error line). */
  detail?: string
}

export interface EnvironmentReport {
  /** Where the tools run: on this computer, or in a WSL2 distribution (M1-15). */
  controller: 'local' | 'wsl'
  tools: ToolReport[]
  /** The minimum the `ansible*` tools were checked against. */
  minAnsibleCore: string
  /** True when every required tool is `ok`. */
  ready: boolean
}

/** Compares dotted version numbers (`2.17.1` vs `2.17`). Non-numeric suffixes (`rc1`) are ignored. */
export function compareVersions(a: string, b: string): number {
  const parts = (value: string) => value.split('.').map((part) => Number.parseInt(part, 10) || 0)
  const left = parts(a)
  const right = parts(b)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0)
    if (difference !== 0) return Math.sign(difference)
  }
  return 0
}

/** A required tool is not there at all: the way out is an installation. */
export function needsInstall(report: EnvironmentReport): boolean {
  return report.tools.some((tool) => requiredTools.includes(tool.name) && tool.state === 'missing')
}

/** A tool is there but broken or too old: the way out is a repair. */
export function needsRepair(report: EnvironmentReport): boolean {
  return report.tools.some((tool) => tool.state === 'broken' || tool.state === 'outdated')
}
