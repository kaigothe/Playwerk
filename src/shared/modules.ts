/*
 * The module explorer: every module and plugin that `ansible-doc` knows on this computer,
 * searchable, with its documentation. Shared by the main process and the window.
 */

/** The kinds of plugin the explorer lists (`ansible-doc -t`). Modules come first. */
export const PLUGIN_TYPES = [
  'module',
  'lookup',
  'filter',
  'test',
  'inventory',
  'callback',
  'connection',
  'become',
] as const
export type PluginType = (typeof PLUGIN_TYPES)[number]

/** One entry of the list: what the search is made from. */
export interface ModuleEntry {
  /** The full name, `ansible.builtin.copy`. */
  name: string
  type: PluginType
  /** `ansible.builtin`, `community.general`, … */
  collection: string
  shortDescription: string
}

export type IndexStatus =
  /** Nothing has been asked yet. */
  | { state: 'idle' }
  /** `ansible-doc` was not found. */
  | { state: 'no-ansible' }
  /** `phase` 'list' reads the names, 'details' the texts that make the search better; the search works from the list on. */
  | { state: 'building'; phase: 'list' | 'details'; done: number; total: number }
  | {
      state: 'ready'
      count: number
      /** The index came from the cache of an earlier run. */
      fromCache: boolean
      /** Collections or batches `ansible-doc` could not read (the rest is complete). */
      problems: number
    }
  | { state: 'failed'; message: string }

export interface SearchRequest {
  query: string
  /** Only this collection (`community.general`); empty for all. */
  collection?: string
  type?: PluginType
  limit?: number
}

/** What the search by meaning (AI search) is doing for this answer. */
export type AiSearchState =
  /** Switched off, or the model is not downloaded: keywords only. */
  | { state: 'off' }
  /** The process with the model is starting: this answer is by keywords, the next one is not. */
  | { state: 'warming' }
  /** The meaning of every module is being worked out (in the background): keywords only for now. */
  | { state: 'indexing'; done: number; total: number }
  /** The answer takes the meaning into account. */
  | { state: 'ready' }

export interface SearchReply {
  hits: ModuleEntry[]
  /** How many entries matched (the hits are the best of them). */
  total: number
  /** The collections of the index, with the number of entries each, for the filter. */
  collections: Array<{ name: string; count: number }>
  status: IndexStatus
  ai: AiSearchState
  /** Names (`type:name`) of the hits that came from the meaning of the request, not from its words. */
  aiHits?: string[]
}

/** A parameter of a module (or a plugin), with its sub-parameters. Text is Markdown. */
export interface DocOption {
  name: string
  type?: string
  elements?: string
  required: boolean
  /** As text: what the documentation gives as the default. */
  default?: string
  choices: string[]
  aliases: string[]
  description: string[]
  versionAdded?: string
  suboptions: DocOption[]
}

/** A value a module returns. Text is Markdown. */
export interface DocReturn {
  name: string
  type?: string
  returned?: string
  description: string[]
  sample?: string
  contains: DocReturn[]
}

export interface ModuleDetail {
  name: string
  type: PluginType
  collection: string
  shortDescription: string
  description: string[]
  options: DocOption[]
  /** The EXAMPLES block, YAML as written in the documentation. */
  examples: string
  returns: DocReturn[]
  notes: string[]
  authors: string[]
  versionAdded?: string
  deprecated?: string
}

export type DetailReply =
  { status: 'ok'; detail: ModuleDetail } | { status: 'not-found' } | { status: 'no-ansible' }
