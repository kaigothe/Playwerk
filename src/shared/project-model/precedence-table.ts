/*
 * The order in which Ansible lets variable definitions win, as data. A higher number wins. The
 * table follows ansible-core 2.17 to 2.22 ("Understanding variable precedence" in its manual);
 * a version that changes the order gets its own table here, nowhere else in the code.
 *
 * Some levels cannot be known from files (command-line values, facts): they are in the table so
 * that the numbers stay Ansible's own, but nothing in a project's files has them.
 */

export type PrecedenceId =
  | 'command-line'
  | 'role-defaults'
  | 'inventory-group-all'
  | 'inventory-file-group'
  | 'inventory-dir-group-all'
  | 'playbook-dir-group-all'
  | 'inventory-dir-group'
  | 'playbook-dir-group'
  | 'inventory-file-host'
  | 'inventory-dir-host'
  | 'playbook-dir-host'
  | 'facts'
  | 'play-vars'
  | 'play-vars-prompt'
  | 'play-vars-files'
  | 'role-vars'
  | 'block-vars'
  | 'task-vars'
  | 'include-vars'
  | 'set-fact'
  | 'role-params'
  | 'include-params'
  | 'extra-vars'

export interface PrecedenceLevel {
  id: PrecedenceId
  /** 1 (lowest) to 22 (highest). */
  level: number
  /** What it is called in the app. */
  title: string
  /** Where it is written; empty when it cannot be seen in files. */
  where: string
}

export const PRECEDENCE_TABLE: readonly PrecedenceLevel[] = [
  { id: 'command-line', level: 1, title: 'Command-line values', where: '' },
  {
    id: 'role-defaults',
    level: 2,
    title: 'Role defaults',
    where: 'roles/<role>/defaults/main.yml',
  },
  {
    id: 'inventory-file-group',
    level: 3,
    title: 'Inventory file group vars',
    where: 'inventory file: vars of a group',
  },
  {
    id: 'inventory-dir-group-all',
    level: 4,
    title: 'Inventory group_vars/all',
    where: '<inventory>/group_vars/all',
  },
  {
    id: 'playbook-dir-group-all',
    level: 5,
    title: 'Playbook group_vars/all',
    where: '<playbook dir>/group_vars/all',
  },
  {
    id: 'inventory-dir-group',
    level: 6,
    title: 'Inventory group_vars/*',
    where: '<inventory>/group_vars/<group>',
  },
  {
    id: 'playbook-dir-group',
    level: 7,
    title: 'Playbook group_vars/*',
    where: '<playbook dir>/group_vars/<group>',
  },
  {
    id: 'inventory-file-host',
    level: 8,
    title: 'Inventory file host vars',
    where: 'inventory file: vars of a host',
  },
  {
    id: 'inventory-dir-host',
    level: 9,
    title: 'Inventory host_vars/*',
    where: '<inventory>/host_vars/<host>',
  },
  {
    id: 'playbook-dir-host',
    level: 10,
    title: 'Playbook host_vars/*',
    where: '<playbook dir>/host_vars/<host>',
  },
  { id: 'facts', level: 11, title: 'Host facts / cached set_facts', where: '' },
  { id: 'play-vars', level: 12, title: 'Play vars', where: 'play: vars' },
  { id: 'play-vars-prompt', level: 13, title: 'Play vars_prompt', where: 'play: vars_prompt' },
  { id: 'play-vars-files', level: 14, title: 'Play vars_files', where: 'play: vars_files' },
  { id: 'role-vars', level: 15, title: 'Role vars', where: 'roles/<role>/vars/main.yml' },
  { id: 'block-vars', level: 16, title: 'Block vars', where: 'block: vars (its tasks only)' },
  { id: 'task-vars', level: 17, title: 'Task vars', where: 'task: vars (that task only)' },
  { id: 'include-vars', level: 18, title: 'include_vars', where: 'task: include_vars' },
  {
    id: 'set-fact',
    level: 19,
    title: 'set_fact / registered vars',
    where: 'task: set_fact, register',
  },
  {
    id: 'role-params',
    level: 20,
    title: 'Role (and include_role) params',
    where: 'play: roles with vars',
  },
  { id: 'include-params', level: 21, title: 'include params', where: 'task: include_* with vars' },
  { id: 'extra-vars', level: 22, title: 'Extra vars (-e)', where: 'command line' },
]

const byId = new Map(PRECEDENCE_TABLE.map((entry) => [entry.id, entry]))

export function levelOf(id: PrecedenceId): number {
  return byId.get(id)!.level
}

export function titleOf(id: PrecedenceId): string {
  return byId.get(id)!.title
}

/** The ids of the levels a project's files can hold (not command line, facts and extra vars). */
export const FILE_LEVELS: readonly PrecedenceId[] = PRECEDENCE_TABLE.filter(
  (entry) => entry.where !== '' && entry.id !== 'extra-vars',
).map((entry) => entry.id)
