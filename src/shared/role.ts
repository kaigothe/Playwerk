/*
 * What a new Ansible role consists of. `ansible-galaxy init` makes the same folders; the files
 * here are kept short and pass ansible-lint, so a new role does not start with findings.
 */

/** A role name: lower case letters, digits and underscores, not starting with a digit. */
export const ROLE_NAME = /^[a-z_][a-z0-9_]*$/

export const MAX_ROLE_NAME = 60

export function validRoleName(name: string): boolean {
  return name.length <= MAX_ROLE_NAME && ROLE_NAME.test(name)
}

/** The folders of a role, relative to its folder. */
export const ROLE_FOLDERS = [
  'tasks',
  'handlers',
  'defaults',
  'vars',
  'meta',
  'files',
  'templates',
] as const

/** The starter files of a role: path relative to its folder, and content. */
export function roleFiles(name: string): Record<string, string> {
  return {
    'tasks/main.yml': `---\n# Tasks of the role ${name}\n`,
    'handlers/main.yml': `---\n# Handlers of the role ${name}\n`,
    'defaults/main.yml': `---\n# Default values of the role ${name} (the easiest to override)\n`,
    'vars/main.yml': `---\n# Values of the role ${name} that should not be overridden\n`,
    'meta/main.yml': `---\ngalaxy_info:\n  author: Playwerk\n  description: The role ${name}\n  license: MIT\n  min_ansible_version: "2.17"\n  platforms: []\n  galaxy_tags: []\ndependencies: []\n`,
    'README.md': `# ${name}\n\nWhat this role does, which variables it takes and what it needs.\n`,
  }
}
