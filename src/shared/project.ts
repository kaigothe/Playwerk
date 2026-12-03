/*
 * Types for a project folder (a Git repository with Ansible content) and the app settings,
 * shared by the main process and the renderer.
 */

/** What Playwerk found in a folder. All paths are relative to the project folder. */
export interface ProjectFacts {
  hasAnsibleCfg: boolean
  /** Inventory files and folders at the usual places. */
  inventories: string[]
  hasPlaybooksDir: boolean
  hasRolesDir: boolean
  hasCollectionsRequirements: boolean
}

/** `.playwerk/project.json` in the project's root folder. Version 1 knows only these two settings. */
export interface ProjectConfig {
  version: 1
  /** Default inventory, relative to the project folder. */
  inventory?: string
  /** Vault IDs the project uses; the app offers to unlock each. */
  vaultIds: string[]
}

export type ProjectConfigError =
  /** The file is not valid JSON; `detail` names the line. */
  | 'json-syntax'
  /** A value has the wrong type or form; `detail` names the key. */
  | 'schema'
  /** `version` is newer than this app understands. */
  | 'unsupported-version'
  | 'unreadable'

export type ProjectConfigState =
  /** No `.playwerk/project.json`: fine, it is optional. */
  | { status: 'none' }
  | { status: 'ok'; config: ProjectConfig }
  | { status: 'invalid'; error: ProjectConfigError; detail: string }

export interface ProjectInfo {
  /** Absolute path of the project folder. */
  path: string
  /** Folder name. */
  name: string
  /** False for a folder with nothing Ansible-like in it: the app then shows a hint. */
  looksLikeAnsible: boolean
  facts: ProjectFacts
  config: ProjectConfigState
}

export interface RecentProject {
  path: string
  name: string
  /** The folder is gone (moved, deleted, drive not mounted). */
  exists: boolean
}

export const themes = ['dark', 'light'] as const
export type Theme = (typeof themes)[number]

export const languages = ['de', 'en'] as const
export type Language = (typeof languages)[number]

/** The settings the renderer can read and change. */
export interface UserSettings {
  theme: Theme
  language: Language
  /** Folder with ansible, ansible-playbook, ... (a venv's or pipx's `bin`); searched before PATH. */
  ansibleBinDir?: string
}

export const MAX_RECENT_PROJECTS = 10
