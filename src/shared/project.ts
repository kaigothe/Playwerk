import type { CleanupIgnore } from './cleanup'
import type { SettingsValues } from './settings/registry'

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

/** The colours an environment can have: names, not CSS (the file is committed and untrusted). */
export const environmentColors = [
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'gray',
] as const
export type EnvironmentColor = (typeof environmentColors)[number]

/**
 * A kind of servers (dev, staging, prod): which inventory groups belong to it, what colour it
 * is shown in, and whether work on it is protected (a real run asks for a confirmation).
 */
export interface ProjectEnvironment {
  name: string
  /** Inventory groups; every host in one of them (or in a group below it) belongs to the environment. */
  groups: string[]
  color: EnvironmentColor
  protection: 'none' | 'high'
}

export const MAX_ENVIRONMENTS = 20

/** One regular check against the repository: a playbook run in check mode, on some servers. */
export interface DriftCheck {
  /** Relative to the project. */
  playbook: string
  /** Host or group names, separated by commas; all hosts of the playbook when left out. */
  limit?: string | undefined
  /** The inventory (relative to the project); the project's default when left out. */
  inventory?: string | undefined
}

export const MAX_DRIFT_CHECKS = 20
export const DRIFT_INTERVAL_MIN_MINUTES = 15
export const DRIFT_INTERVAL_MAX_MINUTES = 10_080
export const DRIFT_INTERVAL_DEFAULT_MINUTES = 360

export interface DriftConfig {
  checks: DriftCheck[]
  intervalMinutes: number
}

/** `.playwerk/project.json` in the project's root folder. */
export interface ProjectConfig {
  version: 1
  /** Default inventory, relative to the project folder. */
  inventory?: string
  /** Vault IDs the project uses; the app offers to unlock each. */
  vaultIds: string[]
  environments: ProjectEnvironment[]
  /** Servers whose load is measured every 5 minutes (names from the inventory). */
  monitoredHosts?: string[]
  /** Regular checks whether the servers still match the repository. */
  drift?: DriftConfig
  /** Exceptions of the clean-up report (M5-01), with the reason for each. */
  cleanup?: { ignore: CleanupIgnore[] }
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

/** The settings the renderer can read and change (derived from the registry, M8-02). */
export type UserSettings = SettingsValues

/** When a changed file is saved without the user asking (like VS Code's `files.autoSave`). */
export const autoSaveModes = ['off', 'afterDelay', 'onFocusChange', 'onWindowChange'] as const
export type AutoSaveMode = (typeof autoSaveModes)[number]
export const AUTO_SAVE_DELAY_MIN_MS = 200
export const AUTO_SAVE_DELAY_MAX_MS = 60_000

export const EXPLORER_WIDTH_DEFAULT = 248
export const EXPLORER_WIDTH_MIN = 180
export const EXPLORER_WIDTH_MAX = 2000
/** The side columns of the Baukasten (M8-07). */
export const BUILDER_PALETTE_WIDTH_DEFAULT = 256
export const BUILDER_PROPERTIES_WIDTH_DEFAULT = 288
export const PANEL_WIDTH_MIN = 200
export const PANEL_WIDTH_MAX = 2000

export const MAX_RECENT_PROJECTS = 10
