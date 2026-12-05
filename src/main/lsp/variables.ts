import type { CompletionEntry } from '@shared/lsp'
import type { ProjectModel, VarDefinition } from '@shared/project-model/types'

/** A variable of the project as the completion offers it. */
export interface ProjectVariable {
  name: string
  /** Where it is defined: the first place and how many more there are. */
  detail: string
  /** Markdown: the value as it stands in the file (never an encrypted one). */
  documentation: string
}

/** The variables the project's files define, one entry per name. */
export function projectVariables(model: ProjectModel): ProjectVariable[] {
  const byName = new Map<string, VarDefinition[]>()
  for (const definition of model.definitions) {
    const list = byName.get(definition.name) ?? []
    list.push(definition)
    byName.set(definition.name, list)
  }
  return [...byName.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, definitions]) => {
      const first = definitions[0]!
      const more = definitions.length - 1
      const shown =
        first.certainty === 'encrypted'
          ? '(encrypted)'
          : first.value === ''
            ? '(empty)'
            : first.value
      return {
        name,
        detail: `${first.path}:${first.line}${more > 0 ? ` (+${more})` : ''}`,
        documentation: `\`${shown.replaceAll('`', "'")}\``,
      }
    })
}

/**
 * Whether the cursor is inside a Jinja expression of the line (`{{ … `, not yet closed) or in the
 * value of `when:`, `failed_when:`, `changed_when:` or `until:`, and what has been typed of the name.
 */
export function expressionContext(line: string, column: number): boolean {
  const before = line.slice(0, Math.max(0, column - 1))
  const open = before.lastIndexOf('{{')
  if (open >= 0 && open > before.lastIndexOf('}}')) return true
  const block = before.lastIndexOf('{%')
  if (block >= 0 && block > before.lastIndexOf('%}')) return true
  return /^\s*(?:-\s+)?(?:when|failed_when|changed_when|until)\s*:\s+\S*$/.test(before)
}

/** The project's variables as completion entries, when the cursor is where one can be written. */
export function variableCompletion(
  line: string,
  column: number,
  variables: ProjectVariable[],
): CompletionEntry[] {
  if (!expressionContext(line, column)) return []
  return variables.map((variable) => ({
    label: variable.name,
    kind: 'variable',
    detail: variable.detail,
    documentation: variable.documentation,
    insertText: variable.name,
    isSnippet: false,
    // After the server's own entries: a variable of the play is nearer than one of the project.
    sortText: `1_${variable.name}`,
  }))
}
