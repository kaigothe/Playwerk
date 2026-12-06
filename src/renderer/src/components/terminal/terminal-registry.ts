import type { SearchAddon } from '@xterm/addon-search'

/** The search of each open terminal, by tab key, for the search field of the view. */
export const searchers = new Map<string, SearchAddon>()
