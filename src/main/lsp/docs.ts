import type { Controller } from '../bridge/controller'
import { markupToMarkdown } from './markup'

/** One parameter of a module, as `ansible-doc` describes it. */
export interface ModuleOption {
  name: string
  type?: string
  required: boolean
  description: string[]
  aliases: string[]
  choices?: unknown[]
  default?: unknown
}

export interface ModuleDoc {
  /** The name as written in the playbook, which may be a short name. */
  name: string
  /** The full name, `ansible.builtin.copy`. */
  fqcn: string
  shortDescription: string
  description: string[]
  options: Record<string, ModuleOption>
}

const arrayOfStrings = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(String) : typeof value === 'string' ? [value] : []

/** The documentation of one module from the JSON `ansible-doc -t module -j <name>` prints. */
export function parseModuleDoc(stdout: string, asked: string): ModuleDoc | null {
  const start = stdout.indexOf('{')
  if (start === -1) return null
  let parsed: Record<string, { doc?: Record<string, unknown> }>
  try {
    parsed = JSON.parse(stdout.slice(start))
  } catch {
    return null
  }
  const entry = parsed[asked] ?? Object.values(parsed)[0]
  const doc = entry?.doc
  if (!doc) return null

  const options: Record<string, ModuleOption> = {}
  for (const [name, raw] of Object.entries(
    (doc['options'] ?? {}) as Record<string, Record<string, unknown>>,
  )) {
    options[name] = {
      name,
      required: raw['required'] === true,
      description: arrayOfStrings(raw['description']),
      aliases: arrayOfStrings(raw['aliases']),
      ...(typeof raw['type'] === 'string' && { type: raw['type'] }),
      ...(Array.isArray(raw['choices']) && { choices: raw['choices'] }),
      ...(raw['default'] !== undefined && { default: raw['default'] }),
    }
  }

  return {
    name: asked,
    fqcn: typeof doc['plugin_name'] === 'string' ? doc['plugin_name'] : asked,
    shortDescription: typeof doc['short_description'] === 'string' ? doc['short_description'] : '',
    description: arrayOfStrings(doc['description']),
    options,
  }
}

/** Module names are letters, digits, dots and underscores; nothing else is passed to a tool. */
const MODULE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.]*$/

export interface ModuleDocsOptions {
  controller: () => Promise<Controller>
  /** Where `ansible-doc` is, or undefined when it cannot be found. */
  findAnsibleDoc: () => Promise<string | undefined>
  /** The environment for the tool (PATH, ANSIBLE_HOME ...); the controller's own when omitted. */
  env?: () => Promise<Readonly<Record<string, string>> | undefined>
  /** How many `ansible-doc` runs go at once. Default 4. */
  concurrency?: number
}

/**
 * Module documentation, from `ansible-doc`, kept for the session: each module is asked for once,
 * however often it is needed, and asks that come together share one run. A module that cannot
 * be found is remembered as such. Reset it when the environment changes.
 */
export class ModuleDocs {
  private readonly cache = new Map<string, Promise<ModuleDoc | null>>()
  private running = 0
  private readonly queue: (() => void)[] = []

  constructor(private readonly options: ModuleDocsOptions) {}

  get(name: string): Promise<ModuleDoc | null> {
    if (!MODULE_NAME.test(name)) return Promise.resolve(null)
    let entry = this.cache.get(name)
    if (!entry) {
      entry = this.limited(() => this.load(name))
      this.cache.set(name, entry)
    }
    return entry
  }

  clear(): void {
    this.cache.clear()
  }

  private async limited<T>(task: () => Promise<T>): Promise<T> {
    const limit = this.options.concurrency ?? 4
    if (this.running >= limit) await new Promise<void>((resolve) => this.queue.push(resolve))
    this.running++
    try {
      return await task()
    } finally {
      this.running--
      this.queue.shift()?.()
    }
  }

  private async load(name: string): Promise<ModuleDoc | null> {
    try {
      const tool = await this.options.findAnsibleDoc()
      if (!tool) return null
      const controller = await this.options.controller()
      const env = await this.options.env?.()
      const result = await controller.run(tool, ['-t', 'module', '-j', name], {
        timeoutMs: 30_000,
        maxCapturedBytes: 8 * 1024 * 1024,
        ...(env && { env }),
      })
      return result.exitCode === 0 ? parseModuleDoc(result.stdout, name) : null
    } catch {
      return null
    }
  }
}

/* ---------- Markdown for hovers ---------- */

const MAX_PARAMETERS_IN_MODULE_HOVER = 40

function describeOption(option: ModuleOption): string {
  const facts = [option.type, option.required ? 'required' : undefined].filter(Boolean).join(', ')
  return facts === '' ? '' : ` *(${facts})*`
}

/** The hover over a module name: what it does and the list of its parameters. */
export function moduleHover(doc: ModuleDoc): string {
  const parts = [
    `**${doc.fqcn}**${doc.shortDescription ? ` — ${markupToMarkdown(doc.shortDescription)}` : ''}`,
  ]
  if (doc.description.length > 0) parts.push(doc.description.map(markupToMarkdown).join('\n\n'))

  const options = Object.values(doc.options)
  if (options.length > 0) {
    // Required parameters first, then alphabetical.
    const sorted = [...options].sort(
      (a, b) => Number(b.required) - Number(a.required) || a.name.localeCompare(b.name),
    )
    const lines = sorted.slice(0, MAX_PARAMETERS_IN_MODULE_HOVER).map((option) => {
      const first = option.description[0] ? `: ${markupToMarkdown(option.description[0])}` : ''
      return `- \`${option.name}\`${describeOption(option)}${first}`
    })
    if (options.length > MAX_PARAMETERS_IN_MODULE_HOVER) {
      lines.push(`- … and ${options.length - MAX_PARAMETERS_IN_MODULE_HOVER} more`)
    }
    parts.push(`**Parameters**\n\n${lines.join('\n')}`)
  }
  return parts.join('\n\n')
}

/** The hover over one parameter. */
export function optionHover(doc: ModuleDoc, option: ModuleOption): string {
  const parts = [`**${option.name}**${describeOption(option)} — \`${doc.fqcn}\``]
  if (option.description.length > 0)
    parts.push(option.description.map(markupToMarkdown).join('\n\n'))
  const facts: string[] = []
  if (option.choices && option.choices.length > 0) {
    facts.push(`Choices: ${option.choices.map((choice) => `\`${String(choice)}\``).join(', ')}`)
  }
  if (option.default !== undefined) facts.push(`Default: \`${String(option.default)}\``)
  if (option.aliases.length > 0)
    facts.push(`Aliases: ${option.aliases.map((alias) => `\`${alias}\``).join(', ')}`)
  if (facts.length > 0) parts.push(facts.join('  \n'))
  return parts.join('\n\n')
}
