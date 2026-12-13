import type { CleanupIgnore } from './cleanup'
import type { AlertLimits } from './monitor'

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

/** The settings the renderer can read and change. */
export interface UserSettings {
  theme: Theme
  language: Language
  /** Folder with ansible, ansible-playbook, ... (a venv's or pipx's `bin`); searched before PATH. */
  ansibleBinDir?: string
  /** Remove spaces at the end of lines when a YAML, INI or shell file is saved. On unless switched off. */
  trimTrailingWhitespace: boolean
  /** Show `#|` documentation blocks rendered; the raw text opens when the cursor enters the block. On unless switched off. */
  renderDocBlocks: boolean
  /** Save changed files by themselves: after a pause, when another file is chosen, or when the window loses focus. Off unless chosen. */
  autoSave: AutoSaveMode
  /** The pause for `afterDelay`, in milliseconds. */
  autoSaveDelayMs: number
  /** Keep running in the tray after the last window is closed. On unless switched off. */
  runInTray: boolean
  /** Start Playwerk when the user logs in (into the tray). Off unless switched on. */
  autostart: boolean
  /** Days terminal recordings are kept before they are deleted. */
  recordingRetentionDays: number
  /** Days the run history is kept before it is deleted. */
  runHistoryDays: number
  /** Search the modules by meaning (the AI model runs on this computer). On unless switched off. */
  aiSearch: boolean
  /** Fetches the Git remote in the background every 15 minutes while the window is active. */
  gitAutoFetch: boolean
  /** Explains terms and errors in everyday words and offers guided tours (M5-04). Off unless switched on. */
  learnMode?: boolean
  /** Width of the file explorer in pixels (M8-01); the window may show less when it is narrow. */
  explorerWidth?: number
  /** Tell the user (a system notification) when a measured server's disk is almost full. On unless switched off. */
  monitorAlerts: boolean
  /** Which measures of a measured server alert, and from what percentage (disk, memory, CPU). */
  monitorLimits: AlertLimits
}

/** When a changed file is saved without the user asking (like VS Code's `files.autoSave`). */
export const autoSaveModes = ['off', 'afterDelay', 'onFocusChange', 'onWindowChange'] as const
export type AutoSaveMode = (typeof autoSaveModes)[number]
export const AUTO_SAVE_DELAY_MIN_MS = 200
export const AUTO_SAVE_DELAY_MAX_MS = 60_000

export const EXPLORER_WIDTH_DEFAULT = 248
export const EXPLORER_WIDTH_MIN = 180
export const EXPLORER_WIDTH_MAX = 2000

export const MAX_RECENT_PROJECTS = 10
