import type { EditorDiagnostic } from '@shared/lsp'
import type { ModuleDoc } from './docs'
import { findTaskModules } from './tasks'

/*
 * Playwerk's own check of parameter names. ansible-lint's rule for it is experimental and off by
 * default, and `ansible-playbook --syntax-check` does not look at module arguments, so a
 * misspelt parameter would otherwise be found only when the playbook runs.
 */

export const DIAGNOSTIC_SOURCE = 'Playwerk'

/**
 * Modules that take parameters beyond those they document: `set_fact` makes variables of
 * whatever is given, `add_host` makes host variables of it. Matched on the last part of the name.
 */
const FREE_PARAMETER_MODULES = new Set(['set_fact', 'set_stats', 'add_host', 'meta'])

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]!
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const current = row[j]!
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1))
      previous = current
    }
  }
  return row[b.length]!
}

/** The parameter that was probably meant, if one is close enough. */
export function suggest(name: string, known: string[]): string | undefined {
  let best: { name: string; score: number } | undefined
  for (const candidate of known) {
    const score = distance(name.toLowerCase(), candidate.toLowerCase())
    // "mod" for "mode": one letter off, and a name that merely starts the same.
    const close =
      score <= Math.max(1, Math.floor(candidate.length / 4)) || candidate.startsWith(name)
    if (close && (!best || score < best.score)) best = { name: candidate, score }
  }
  return best?.name
}

/**
 * Finds parameters that the module does not have. `getDoc` gives a module's documentation, or
 * null when it is unknown (a collection that is not installed): such a module is left alone
 * instead of being reported, because Playwerk cannot tell a typo from a missing collection.
 */
export async function validateParameters(
  text: string,
  getDoc: (module: string) => Promise<ModuleDoc | null>,
): Promise<EditorDiagnostic[]> {
  const modules = findTaskModules(text).filter((task) => task.params.length > 0)
  const docs = new Map(
    await Promise.all(
      [...new Set(modules.map((task) => task.module))].map(
        async (name) => [name, await getDoc(name)] as const,
      ),
    ),
  )

  const diagnostics: EditorDiagnostic[] = []
  for (const task of modules) {
    const doc = docs.get(task.module)
    if (!doc || Object.keys(doc.options).length === 0) continue
    if (FREE_PARAMETER_MODULES.has(task.module.split('.').at(-1) ?? '')) continue

    const known = new Set<string>()
    for (const option of Object.values(doc.options)) {
      known.add(option.name)
      for (const alias of option.aliases) known.add(alias)
    }

    for (const param of task.params) {
      if (known.has(param.name)) continue
      const guess = suggest(param.name, [...known])
      diagnostics.push({
        ...param.range,
        severity: 'error',
        message:
          `Unknown parameter "${param.name}" for ${task.module}.` +
          (guess ? ` Did you mean "${guess}"?` : ''),
        source: DIAGNOSTIC_SOURCE,
        code: 'unknown-parameter',
      })
    }
  }
  return diagnostics
}
