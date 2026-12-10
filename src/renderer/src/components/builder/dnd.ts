import type { Block } from '@shared/blocks/model'

export const BLOCK_MIME = 'application/x-playwerk-block'
export const MODULE_MIME = 'application/x-playwerk-module'
export const SNIPPET_MIME = 'application/x-playwerk-snippet'
export const ROLE_MIME = 'application/x-playwerk-role'

/** The blocks that are on screen, in order (for the arrow keys). */
export function visibleBlocks(blocks: Block[], collapsed: Set<string>): Block[] {
  const out: Block[] = []
  const walk = (list: Block[]) => {
    for (const block of list) {
      out.push(block)
      if (!collapsed.has(block.id)) for (const section of block.sections) walk(section.blocks)
    }
  }
  walk(blocks)
  return out
}
