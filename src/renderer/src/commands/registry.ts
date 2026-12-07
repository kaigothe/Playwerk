import type { Rankable } from './score'

/** One entry of the command palette. */
export interface PaletteItem extends Rankable {
  kind: 'command' | 'file' | 'host' | 'module'
  /** The key combination that does the same, shown at the side. */
  shortcut?: string
  run: () => void | Promise<void>
}

type Source = () => PaletteItem[]

const sources = new Map<string, Source>()

/**
 * Every area puts its actions in here (`registerCommands('editor', () => [...])`). The source is
 * asked each time the palette opens, so titles follow the language and an action can leave out
 * what does not apply (closing a project when none is open). Returns the function that removes it.
 */
export function registerCommands(id: string, source: Source): () => void {
  sources.set(id, source)
  return () => {
    if (sources.get(id) === source) sources.delete(id)
  }
}

/** All commands of all sources, in the order the sources were registered. */
export function collectCommands(): PaletteItem[] {
  return [...sources.values()].flatMap((source) => source())
}
