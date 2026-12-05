import type { AppliesTo } from './applies'
import type { HostResolution } from './precedence'
import type { ProjectModel, VarDefinition, VarUsage } from './types'

/** What the window asks of the model: counts, and everything about one variable. */
export interface ModelSummary {
  definitions: number
  usages: number
  /** Variables that have at least one definition. */
  variables: number
  dynamic: number
  encrypted: number
  problems: ProjectModel['problems']
  encryptedFiles: string[]
}

export interface VariableInfo {
  name: string
  definitions: VarDefinition[]
  usages: VarUsage[]
}

export function summarize(model: ProjectModel): ModelSummary {
  return {
    definitions: model.definitions.length,
    usages: model.usages.length,
    variables: new Set(model.definitions.map((definition) => definition.name)).size,
    dynamic: model.definitions.filter((definition) => definition.certainty === 'dynamic').length,
    encrypted: model.definitions.filter((definition) => definition.certainty === 'encrypted')
      .length,
    problems: model.problems,
    encryptedFiles: model.encryptedFiles,
  }
}

const LIMIT = 500

/** Every definition and use of a name (the first `LIMIT` of each). */
export function lookup(model: ProjectModel, name: string): VariableInfo {
  return {
    name,
    definitions: model.definitions.filter((definition) => definition.name === name).slice(0, LIMIT),
    usages: model.usages.filter((usage) => usage.name === name).slice(0, LIMIT),
  }
}

/** Which hosts a variable of a `group_vars` or `host_vars` file applies to. */
export type AppliesToResult =
  | ({ status: 'ok' } & AppliesTo)
  /** The file is no such file, or does not define the name; or the project has no usable inventory. */
  | { status: 'none' }

/** What the window gets when it asks where the variables of a host come from. */
export type HostVariablesResult =
  | { status: 'ok'; resolution: HostResolution }
  | { status: 'no-inventory' }
  /** Something in the inventory is encrypted and no vault is unlocked. */
  | { status: 'vault-locked' }
  | { status: 'unknown-host' }
  | { status: 'failed'; message: string }
