/*
 * Template preview: a Jinja template as it is rendered for one server, and as a difference to the
 * file on the server. Ansible does the work; these are the shapes the window and the main process
 * exchange.
 */

/** A play of the project, whose `vars` and `vars_files` can be part of the context. */
export interface PlayRef {
  playbook: string
  play: string
}

export interface TemplateRequest {
  /** The template, relative to the project. */
  path: string
  host: string
  /** The inventory; the project's preferred one when omitted. */
  source?: string | undefined
  play?: PlayRef | undefined
  /** The user's own values, as YAML (a mapping); they win over everything else. */
  extraVars?: string | undefined
}

/** What is common to the replies that did not work out. */
export type TemplateProblem =
  | { status: 'no-inventory' }
  | { status: 'no-ansible' }
  | { status: 'vault-locked' }
  | { status: 'not-found' }
  /** The own values are no YAML mapping. */
  | { status: 'invalid-extra'; message: string }
  /** Ansible could not do it, for a reason that is not the template. */
  | { status: 'failed'; message: string }

export type RenderReply =
  | {
      status: 'ok'
      text: string
      /** Names the role's own `defaults` or `vars` gave, because nothing else defined them. */
      fromRole: string[]
      ms: number
    }
  /** The template has a mistake (syntax, an undefined variable, an unknown filter). */
  | { status: 'error'; message: string; line?: number }
  | TemplateProblem

export type DiffReply =
  | {
      status: 'ok'
      /** The difference as `ansible --diff` prints it; empty when the file is as the template would make it. */
      diff: string
      changed: boolean
    }
  | { status: 'error'; message: string; line?: number }
  | TemplateProblem

export interface DiffRequest extends TemplateRequest {
  /** Where the file lies on the server; Ansible fills in variables in it. */
  dest: string
}

/** What the window offers to choose from for a template. */
export interface TemplateContext {
  plays: PlayRef[]
  /** Targets that tasks of the project give for a template of this name. */
  dests: string[]
}

/** What the playground gets: an expression or a template, for a server or with the own values only. */
export interface EvaluateRequest {
  /** `foo | upper`, `{{ foo | upper }}`, or a template with text around `{{ }}` and `{% %}`. */
  input: string
  /** Empty (or left out): no server, only the own values. */
  host?: string | undefined
  source?: string | undefined
  extraVars?: string | undefined
}

/** The kind of value an expression gave; `text` is a template, rendered to a string. */
export type ValueType = 'string' | 'number' | 'boolean' | 'list' | 'dict' | 'none' | 'text'

export type EvaluateReply =
  | {
      status: 'ok'
      type: ValueType
      /** The value, as JSON-able data (for a template: the text). */
      value: unknown
      /** The value as it is shown: a string as it is, anything else as JSON. */
      text: string
      ms: number
    }
  | { status: 'error'; message: string; line?: number }
  | TemplateProblem

/** Is this a file that holds a Jinja template? By name or by the folder it lies in. */
export function isTemplatePath(path: string): boolean {
  return /\.(j2|jinja2?|jinja)$/i.test(path) || /(^|\/)templates\//.test(path)
}

/** `roles/web/templates/site.conf.j2` → `roles/web`; undefined for a template outside a role. */
export function roleOfTemplate(path: string): string | undefined {
  const match = /^(.*?roles\/[^/]+)\/templates\//.exec(path)
  return match?.[1]
}
