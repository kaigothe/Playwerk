import { parse, stringify } from 'yaml'
import { buildProjectDocs } from './docs-export/model'
import { renderRoleReadme, type DocLanguage } from './docs-export/render'
import { validRoleName } from './role'

/*
 * The role assistant (M5-03): from a few answers — name, purpose, platforms, variables — the files
 * of a new role, with `argument_specs` so that Ansible checks the variables, and `#|` documentation
 * in the defaults. Pure: the window shows the files before anything is written, the main process
 * writes what this function makes from the same request.
 */

export const VARIABLE_TYPES = ['str', 'int', 'bool', 'list', 'dict', 'path'] as const
export type VariableType = (typeof VARIABLE_TYPES)[number]

export const PLATFORMS = ['Debian', 'Ubuntu', 'EL', 'Fedora', 'Archlinux', 'MacOSX'] as const

export interface RoleVariableInput {
  name: string
  description: string
  type: VariableType
  /** As typed: `80`, `true`, `[a, b]`; empty for none. */
  default: string
  required: boolean
}

export interface RoleRequest {
  name: string
  purpose: string
  platforms: string[]
  variables: RoleVariableInput[]
  /** A Molecule scenario (Docker driver). */
  molecule: boolean
  author: string
}

export interface GeneratedFile {
  /** Relative to the project. */
  path: string
  content: string
}

export type RoleProblem =
  | { field: 'name'; code: 'invalid' }
  | { field: 'purpose'; code: 'multiline' | 'long' }
  | { field: 'variable'; index: number; code: 'name' | 'duplicate' | 'default' | 'description' }

const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/** What the default text means for the type; undefined when it does not fit. */
export function parseDefault(type: VariableType, text: string): { value: unknown } | undefined {
  const raw = text.trim()
  if (raw === '') return undefined
  switch (type) {
    case 'int':
      return /^-?\d+$/.test(raw) ? { value: Number(raw) } : undefined
    case 'bool':
      return raw === 'true' || raw === 'false' ? { value: raw === 'true' } : undefined
    case 'str':
    case 'path':
      return { value: text }
    case 'list':
    case 'dict': {
      try {
        const value: unknown = parse(raw)
        const ok =
          type === 'list'
            ? Array.isArray(value)
            : value !== null && typeof value === 'object' && !Array.isArray(value)
        return ok ? { value } : undefined
      } catch {
        return undefined
      }
    }
  }
}

/** What is wrong with the answers; empty when the role can be made. */
export function checkRequest(request: RoleRequest): RoleProblem[] {
  const problems: RoleProblem[] = []
  if (!validRoleName(request.name)) problems.push({ field: 'name', code: 'invalid' })
  if (/[\r\n]/.test(request.purpose)) problems.push({ field: 'purpose', code: 'multiline' })
  else if (request.purpose.length > 300) problems.push({ field: 'purpose', code: 'long' })
  const seen = new Set<string>()
  request.variables.forEach((variable, index) => {
    if (!VARIABLE_NAME.test(variable.name))
      problems.push({ field: 'variable', index, code: 'name' })
    else if (seen.has(variable.name)) problems.push({ field: 'variable', index, code: 'duplicate' })
    seen.add(variable.name)
    if (variable.description.length > 1000)
      problems.push({ field: 'variable', index, code: 'description' })
    if (variable.default.trim() !== '' && !parseDefault(variable.type, variable.default))
      problems.push({ field: 'variable', index, code: 'default' })
  })
  return problems
}

/**
 * What ansible-lint would say about the names: a variable of a role starts with the name of the role
 * (`webserver_port`), or it can clash with a variable of another role. Not an error: the role works.
 */
export function namingWarnings(request: RoleRequest): number[] {
  const prefix = `${request.name}_`
  return request.variables.flatMap((variable, index) =>
    variable.name !== '' && !variable.name.startsWith(prefix) ? [index] : [],
  )
}

const yaml = (value: unknown): string => stringify(value, { lineWidth: 0 })

/** The files of the role, with their content, relative to the project. Call `checkRequest` first. */
export function generateRole(request: RoleRequest, language: DocLanguage = 'de'): GeneratedFile[] {
  const { name } = request
  const base = `roles/${name}`
  const files: GeneratedFile[] = []
  const add = (path: string, content: string) => files.push({ path: `${base}/${path}`, content })

  const options: Record<string, unknown> = {}
  const defaults: string[] = [
    `---`,
    `# Default values of the role ${name} (the easiest to override)`,
  ]
  for (const variable of request.variables) {
    const option: Record<string, unknown> = { type: variable.type }
    if (variable.description.trim() !== '') option['description'] = variable.description.trim()
    const parsed = parseDefault(variable.type, variable.default)
    if (variable.required) option['required'] = true
    if (parsed && !variable.required) option['default'] = parsed.value
    options[variable.name] = option
    if (parsed && !variable.required) {
      if (variable.description.trim() !== '') {
        for (const line of variable.description.trim().split(/\r?\n/)) defaults.push(`#| ${line}`)
      }
      defaults.push(yaml({ [variable.name]: parsed.value }).trimEnd())
    }
  }

  add('defaults/main.yml', `${defaults.join('\n')}\n`)
  add('tasks/main.yml', `---\n# Tasks of the role ${name}\n`)
  add('handlers/main.yml', `---\n# Handlers of the role ${name}\n`)
  add('vars/main.yml', `---\n# Values of the role ${name} that should not be overridden\n`)
  add('files/.gitkeep', '')
  add('templates/.gitkeep', '')
  add(
    'meta/main.yml',
    `---\n${yaml({
      galaxy_info: {
        author: request.author.trim() === '' ? 'Playwerk' : request.author.trim(),
        description: request.purpose.trim() === '' ? `The role ${name}` : request.purpose.trim(),
        license: 'MIT',
        min_ansible_version: '2.17',
        platforms: request.platforms.map((platform) => ({ name: platform, versions: ['all'] })),
        galaxy_tags: [],
      },
      dependencies: [],
    })}`,
  )
  add(
    'meta/argument_specs.yml',
    `---\n${yaml({
      argument_specs: {
        main: {
          short_description:
            request.purpose.trim() === '' ? `The role ${name}` : request.purpose.trim(),
          options,
        },
      },
    })}`,
  )

  if (request.molecule) {
    add(
      'molecule/default/molecule.yml',
      `---\n${yaml({
        dependency: { name: 'galaxy' },
        driver: { name: 'docker' },
        platforms: [
          {
            name: 'instance',
            image: 'docker.io/geerlingguy/docker-debian12-ansible:latest',
            pre_build_image: true,
          },
        ],
        provisioner: { name: 'ansible' },
        verifier: { name: 'ansible' },
      })}`,
    )
    add(
      'molecule/default/converge.yml',
      `---\n${yaml([
        {
          name: 'Converge',
          hosts: 'all',
          gather_facts: true,
          tasks: [{ name: 'Include the role', 'ansible.builtin.include_role': { name } }],
        },
      ])}`,
    )
    add(
      'molecule/default/verify.yml',
      `---\n${yaml([
        {
          name: 'Verify',
          hosts: 'all',
          gather_facts: false,
          tasks: [
            {
              name: 'Check that the instance answers',
              'ansible.builtin.ping': null,
            },
          ],
        },
      ])}`,
    )
  }

  // The README is the generated documentation of the role, as the export makes it later (with the
  // markers, so an export brings it up to date without touching what is written around it).
  const doc = buildProjectDocs(
    name,
    files
      .filter((file) => /\.ya?ml$/.test(file.path))
      .map((file) => ({ path: file.path, text: file.content })),
  ).roles.find((role) => role.name === name)
  add('README.md', doc ? renderRoleReadme(doc, language) : `# ${name}\n`)
  return files
}
