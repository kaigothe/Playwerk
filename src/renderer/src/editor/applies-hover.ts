import type { AppliesToResult } from '@shared/project-model/query'
import { unwrap } from '@renderer/lib/ipc'
import i18n from '@renderer/i18n'
import { pathOfModel } from './lsp-providers'
import type { MonacoApi } from './monaco'

const SHOWN = 12
const GROUP_OR_HOST_FILE = /(?:^|\/)(?:group|host)_vars\//

/** A list of host names for the hover: the first few, then how many more. Names are code, never Markdown. */
function hostList(hosts: string[], t: (key: string, options?: Record<string, unknown>) => string) {
  const shown = hosts.slice(0, SHOWN).map((host) => `\`${host.replaceAll('`', '')}\``)
  const more = hosts.length - shown.length
  return more > 0
    ? `${shown.join(', ')} ${t('editor.appliesMore', { count: more })}`
    : shown.join(', ')
}

/** The hover text for a variable of a group_vars or host_vars file; undefined when there is nothing to say. */
export function appliesMarkdown(
  result: AppliesToResult,
  t: (key: string, options?: Record<string, unknown>) => string = (key, options) =>
    String(i18n.t(key as never, options as never)),
): string | undefined {
  if (result.status !== 'ok') return undefined
  const { effective, covered, truncated } = result
  if (effective.length === 0 && covered.length === 0) return t('editor.appliesNone')
  const lines: string[] = []
  if (effective.length > 0) {
    lines.push(
      `**${t('editor.appliesEffective', { count: effective.length })}** ${hostList(effective, t)}`,
    )
  }
  if (covered.length > 0) {
    lines.push(
      `**${t('editor.appliesCovered', { count: covered.length })}** ${hostList(covered, t)}`,
    )
  }
  if (truncated) lines.push(`*${t('editor.appliesTruncated')}*`)
  return lines.join('\n\n')
}

/**
 * The other direction of "where does a value come from": on the name of a variable in a
 * `group_vars` or `host_vars` file, the hosts it applies to and where another definition wins.
 */
export function registerAppliesHover(monaco: MonacoApi): void {
  monaco.languages.registerHoverProvider('yaml', {
    async provideHover(model, position) {
      const path = pathOfModel(model)
      if (!path || !GROUP_OR_HOST_FILE.test(path)) return null
      const line = model.getLineContent(position.lineNumber)
      // Only the name of a top-level variable: `name:` at the start of the line.
      const key = /^([A-Za-z_]\w*)\s*:/.exec(line)
      if (!key || position.column > key[1]!.length + 1) return null
      const result = await unwrap(window.playwerk.model.appliesTo({ path, name: key[1]! })).catch(
        () => undefined,
      )
      const value = result && appliesMarkdown(result)
      if (!value) return null
      return {
        contents: [{ value, isTrusted: false, supportHtml: false }],
        range: {
          startLineNumber: position.lineNumber,
          startColumn: 1,
          endLineNumber: position.lineNumber,
          endColumn: key[1]!.length + 1,
        },
      }
    },
  })
}
