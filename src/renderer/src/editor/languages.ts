/** The language ids the editor knows, by name. `plaintext` is Monaco's own. */
export type EditorLanguage = 'yaml' | 'jinja2' | 'ini' | 'markdown' | 'shell' | 'plaintext'

const BY_EXTENSION: Record<string, EditorLanguage> = {
  yml: 'yaml',
  yaml: 'yaml',
  j2: 'jinja2',
  jinja: 'jinja2',
  jinja2: 'jinja2',
  ini: 'ini',
  cfg: 'ini',
  md: 'markdown',
  markdown: 'markdown',
  sh: 'shell',
  bash: 'shell',
}

/** Ansible's inventory in INI form has no extension. */
const BY_NAME: Record<string, EditorLanguage> = {
  hosts: 'ini',
  inventory: 'ini',
  '.gitignore': 'plaintext',
}

/**
 * The language of a file, from its name. A `.j2` template is highlighted as Jinja2 whatever
 * it is a template for; the one rule (no guessing at the content) keeps this predictable.
 */
export function languageFor(path: string): EditorLanguage {
  const name = (path.split('/').pop() ?? path).toLowerCase()
  const byName = BY_NAME[name]
  if (byName) return byName
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return 'plaintext'
  return BY_EXTENSION[name.slice(dot + 1)] ?? 'plaintext'
}

/** What the editor's status line shows for a language. */
export const languageLabels: Record<EditorLanguage, string> = {
  yaml: 'YAML',
  jinja2: 'Jinja2',
  ini: 'INI',
  markdown: 'Markdown',
  shell: 'Shell',
  plaintext: 'Text',
}
