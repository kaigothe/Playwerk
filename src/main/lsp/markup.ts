import { escapeMarkdown } from './convert'

/*
 * Ansible's documentation uses its own inline markup: C(code), I(italic), B(bold), M(module),
 * O(option), V(value), U(url), L(text,url), R(text,ref), P(plugin) and HORIZONTALLINE. This turns
 * it into Markdown. Text around the markup is escaped, so a stray `*` or `<` in the documentation
 * cannot change how it is shown. Links are written as text: a hover does not open pages.
 */

const MARKUP = /\b([CIBMOVUELRP])\(((?:[^()]|\([^()]*\))*)\)/g

function code(text: string): string {
  // Longer fences when the text itself contains backticks.
  const fence = text.includes('`') ? '``' : '`'
  return `${fence}${text}${fence}`
}

function convertOne(kind: string, argument: string): string {
  switch (kind) {
    case 'C':
    case 'M':
    case 'O':
    case 'V':
    case 'P':
      return code(argument)
    case 'E':
      return code(`$${argument}`)
    case 'I':
      return `*${escapeMarkdown(argument)}*`
    case 'B':
      return `**${escapeMarkdown(argument)}**`
    case 'U':
      return code(argument)
    case 'L':
    case 'R': {
      const comma = argument.lastIndexOf(',')
      const label = comma === -1 ? argument : argument.slice(0, comma).trim()
      return escapeMarkdown(label)
    }
    default:
      return escapeMarkdown(argument)
  }
}

export function markupToMarkdown(text: string): string {
  let result = ''
  let last = 0
  for (const match of text.matchAll(MARKUP)) {
    result += escapeMarkdown(text.slice(last, match.index))
    result += convertOne(match[1]!, match[2]!)
    last = match.index + match[0].length
  }
  result += escapeMarkdown(text.slice(last))
  return result.replaceAll('HORIZONTALLINE', '\n\n---\n\n')
}
