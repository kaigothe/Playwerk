/*
 * Ansible 2.22 does not say in which line of a template the mistake is. This finds it from what
 * the message says: the name that is undefined, the filter that does not exist, the block that is
 * not closed. When it cannot tell, it says nothing rather than point at a wrong line.
 */

/** The message of the template error out of the long text Ansible prints for a failed task. */
export function templateMessage(output: string): string | undefined {
  const resolving = /Error while resolving value for '[^']*': (.*)/.exec(output)
  if (resolving) return resolving[1]!.trim()
  const failed = /\[ERROR\]: (?:Task failed: )?(.*)/.exec(output)
  if (failed) return failed[1]!.trim()
  const fatal = /fatal: \[[^\]]*\]: FAILED! => (.*)/.exec(output)
  if (fatal) {
    try {
      const parsed = JSON.parse(fatal[1]!) as { msg?: unknown }
      if (typeof parsed.msg === 'string') return parsed.msg
    } catch {
      // The line is cut or no JSON: take it as it is.
    }
    return fatal[1]!.trim()
  }
  return undefined
}

const BLOCKS = new Set([
  'if',
  'for',
  'block',
  'macro',
  'call',
  'filter',
  'set',
  'raw',
  'with',
  'autoescape',
  'trans',
])
const TAG = /\{%[-+]?\s*(\w+)([^%]*?)[-+]?%\}/g

interface Opener {
  tag: string
  line: number
}

/** The line of the block that is opened and never closed (the innermost), if the template has one. */
function unclosedBlock(template: string, wanted?: string): number | undefined {
  const stack: Opener[] = []
  const lines = template.split('\n')
  lines.forEach((text, index) => {
    for (const match of text.matchAll(TAG)) {
      const tag = match[1]!
      const rest = match[2] ?? ''
      if (tag.startsWith('end')) {
        const name = tag.slice(3)
        for (let k = stack.length - 1; k >= 0; k--) {
          if (stack[k]!.tag === name) {
            stack.length = k
            break
          }
        }
      } else if (BLOCKS.has(tag)) {
        // `{% set x = 1 %}` has no end tag; only the block form (`{% set x %}`) does.
        if (tag === 'set' && /=/.test(rest)) continue
        stack.push({ tag, line: index + 1 })
      }
    }
  })
  const open = wanted ? [...stack].reverse().find((entry) => entry.tag === wanted) : stack.at(-1)
  return open?.line
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The first line in which `name` occurs inside `{{ … }}` or `{% … %}`. */
function lineWithName(template: string, name: string): number | undefined {
  const word = new RegExp(`(?<![\\w.])${escapeRegExp(name)}(?![\\w])`)
  const lines = template.split('\n')
  for (let index = 0; index < lines.length; index++) {
    const text = lines[index]!
    for (const match of text.matchAll(/\{\{(.*?)\}\}|\{%(.*?)%\}/g)) {
      if (word.test(match[1] ?? match[2] ?? '')) return index + 1
    }
  }
  return undefined
}

/** The 1-based line of the mistake the message tells about, or undefined when the message does not say enough. */
export function findErrorLine(template: string, message: string): number | undefined {
  const stated = /\bline (\d+)\b/i.exec(message)
  if (stated) return Number(stated[1])

  const undefinedName = /'([^']+)' is undefined/.exec(message)
  if (undefinedName) return lineWithName(template, undefinedName[1]!.split('.')[0]!)

  const noFilter = /No (?:filter|test) named '([^']+)'/.exec(message)
  if (noFilter) return lineWithName(template, noFilter[1]!)

  if (/Unexpected end of template/i.test(message)) {
    const innermost = /innermost block that needs to be closed is '(\w+)'/.exec(message)
    return unclosedBlock(template, innermost?.[1])
  }
  const unknownTag = /Encountered unknown tag '(\w+)'/.exec(message)
  if (unknownTag) return lineWithName(template, unknownTag[1]!)

  // "unexpected '}'" and similar: the line of a `{{` that is not closed on its own line.
  if (/unexpected|expected token/i.test(message)) {
    const lines = template.split('\n')
    for (let index = 0; index < lines.length; index++) {
      const text = lines[index]!
      const opens = (text.match(/\{\{/g) ?? []).length
      const closes = (text.match(/\}\}/g) ?? []).length
      if (opens !== closes) return index + 1
    }
  }
  return undefined
}
