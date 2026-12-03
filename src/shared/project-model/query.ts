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
