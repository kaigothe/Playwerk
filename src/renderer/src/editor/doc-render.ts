import DOMPurify from 'dompurify'
import { marked } from 'marked'
import type { editor } from 'monaco-editor'
import { parseDocComments } from '@shared/doc-comments'

const TAGS = [
  'p',
  'strong',
  'em',
  'del',
  'code',
  'pre',
  'ul',
  'ol',
  'li',
  'blockquote',
  'br',
  'hr',
  'a',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
]

/**
 * The Markdown of a documentation block as safe DOM. What the author of a comment wrote cannot
 * run: only the tags above and `https` links survive (no HTML of its own, no scripts, no images,
 * no other link types), and a link does not navigate the window itself but goes to `openLink`.
 */
export function renderDocMarkdown(markdown: string, openLink: (url: string) => void): HTMLElement {
  const html = marked.parse(markdown, { async: false, gfm: true }) as string
  const body = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: TAGS,
    ALLOWED_ATTR: ['href'],
    ALLOWED_URI_REGEXP: /^https:/i,
    RETURN_DOM: true,
  }) as unknown as HTMLElement
  for (const link of body.querySelectorAll('a')) {
    const url = link.getAttribute('href')
    link.removeAttribute('href')
    if (!url) continue
    link.setAttribute('role', 'link')
    link.setAttribute('tabindex', '0')
    link.title = url
    link.dataset['url'] = url
    link.addEventListener('mousedown', (event) => event.stopPropagation())
    link.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      openLink(url)
    })
  }
  const fragment = document.createElement('div')
  fragment.append(...body.childNodes)
  return fragment
}

/** The part of Monaco's editor that is not in its public typings: hide whole line ranges. */
type WithHiddenAreas = editor.IStandaloneCodeEditor & {
  setHiddenAreas?: (
    ranges: Array<{
      startLineNumber: number
      startColumn: number
      endLineNumber: number
      endColumn: number
    }>,
    source?: unknown,
  ) => void
}

const SOURCE = 'playwerk-doc-blocks'

/**
 * Shows each `#|` block as rendered text instead of its raw lines, unless the cursor is in the
 * block: then the raw text is there to edit. Clicking the rendered block puts the cursor into it.
 * Without Monaco's way to hide lines, nothing changes and the raw lines stay.
 */
export function attachDocBlocks(
  instance: editor.IStandaloneCodeEditor,
  options: { enabled: () => boolean; openLink: (url: string) => void },
): { refresh: () => void; dispose: () => void } {
  const hidden = (instance as WithHiddenAreas).setHiddenAreas?.bind(instance)
  let zoneIds: string[] = []
  let observers: ResizeObserver[] = []
  let shown = ''
  // Which block a zone shows, to find it again when the zone is clicked.
  const blockOfZone = new Map<string, number>()

  const clear = () => {
    if (zoneIds.length > 0) {
      instance.changeViewZones((accessor) => zoneIds.forEach((id) => accessor.removeZone(id)))
    }
    zoneIds = []
    blockOfZone.clear()
    observers.forEach((observer) => observer.disconnect())
    observers = []
    if (shown !== '') hidden?.([], SOURCE)
    shown = ''
  }

  const refresh = () => {
    const model = instance.getModel()
    if (!hidden || !model || !options.enabled() || model.getLanguageId() !== 'yaml') {
      clear()
      return
    }
    const cursor = instance.getPosition()?.lineNumber ?? 0
    const blocks = parseDocComments(model.getValue()).filter(
      (block) => cursor < block.startLine || cursor > block.endLine,
    )
    const key = blocks
      .map((block) => `${block.startLine}-${block.endLine}:${block.markdown}`)
      .join('\n')
    if (key === shown) return
    clear()
    shown = key
    if (blocks.length === 0) return
    hidden(
      blocks.map((block) => ({
        startLineNumber: block.startLine,
        startColumn: 1,
        endLineNumber: block.endLine,
        endColumn: model.getLineMaxColumn(block.endLine),
      })),
      SOURCE,
    )
    instance.changeViewZones((accessor) => {
      for (const block of blocks) {
        const outer = document.createElement('div')
        outer.className = 'playwerk-doc-zone'
        outer.dataset['testid'] = 'doc-block'
        const inner = document.createElement('div')
        inner.className = 'playwerk-doc-render'
        inner.append(renderDocMarkdown(block.markdown, options.openLink))
        outer.append(inner)
        // The line after the zone is hidden: the zone must show although it sits next to hidden lines.
        const zone = {
          afterLineNumber: block.startLine - 1,
          heightInPx: 24,
          domNode: outer,
          showInHiddenAreas: true,
        }
        const id = accessor.addZone(zone)
        zoneIds.push(id)
        blockOfZone.set(id, block.startLine)
        const observer = new ResizeObserver(() => {
          const height = inner.offsetHeight
          if (height > 0 && height !== zone.heightInPx) {
            zone.heightInPx = height
            instance.changeViewZones((later) => later.layoutZone(id))
          }
        })
        observer.observe(inner)
        observers.push(observer)
      }
    })
  }

  const watchers = [
    instance.onDidChangeModel(refresh),
    instance.onDidChangeModelContent(refresh),
    instance.onDidChangeCursorPosition(refresh),
    // Monaco takes the mouse for the zones: a click on a link opens it, any other click puts the
    // cursor into the block, which shows its raw text.
    instance.onMouseDown((event) => {
      const detail = (event.target as { detail?: unknown }).detail
      const zoneId =
        typeof detail === 'object' && detail !== null && 'viewZoneId' in detail
          ? String((detail as { viewZoneId: unknown }).viewZoneId)
          : undefined
      const line = zoneId === undefined ? undefined : blockOfZone.get(zoneId)
      if (line === undefined) return
      const url = event.target.element?.closest<HTMLElement>('a[data-url]')?.dataset['url']
      if (url) {
        options.openLink(url)
        return
      }
      instance.setPosition({ lineNumber: line, column: 1 })
      instance.focus()
    }),
  ]
  refresh()
  return {
    refresh,
    dispose() {
      watchers.forEach((watcher) => watcher.dispose())
      clear()
    },
  }
}
