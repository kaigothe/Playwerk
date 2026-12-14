import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'
import { ALERT_LIMIT_MAX, ALERT_LIMIT_MIN, DEFAULT_ALERT_LIMITS } from '@shared/monitor'
import {
  AUTO_SAVE_DELAY_MAX_MS,
  AUTO_SAVE_DELAY_MIN_MS,
  EXPLORER_WIDTH_DEFAULT,
  EXPLORER_WIDTH_MAX,
  EXPLORER_WIDTH_MIN,
  autoSaveModes,
  languages,
  MAX_RECENT_PROJECTS,
  themes,
} from '@shared/project'

/** Version of the file format. Raise it, and add a step to `migrate`, when the format changes. */
export const SETTINGS_SCHEMA_VERSION = 1

const bounds = z.object({
  x: z.int().optional(),
  y: z.int().optional(),
  width: z.int().min(200),
  height: z.int().min(200),
  maximized: z.boolean().default(false),
})
export type WindowBounds = z.infer<typeof bounds>

const alertLimit = z.object({
  enabled: z.boolean(),
  percent: z.int().min(ALERT_LIMIT_MIN).max(ALERT_LIMIT_MAX),
})

const settingsSchema = z.object({
  schemaVersion: z.literal(SETTINGS_SCHEMA_VERSION),
  theme: z.enum(themes).default('dark'),
  language: z.enum(languages).default('de'),
  ansibleBinDir: z.string().optional(),
  trimTrailingWhitespace: z.boolean().default(true),
  renderDocBlocks: z.boolean().default(true),
  autoSave: z.enum(autoSaveModes).default('off'),
  autoSaveDelayMs: z.int().min(AUTO_SAVE_DELAY_MIN_MS).max(AUTO_SAVE_DELAY_MAX_MS).default(1000),
  runInTray: z.boolean().default(true),
  autostart: z.boolean().default(false),
  monitorAlerts: z.boolean().default(true),
  monitorLimits: z
    .object({ disk: alertLimit, mem: alertLimit, cpu: alertLimit })
    .default(DEFAULT_ALERT_LIMITS),
  recordingRetentionDays: z.int().min(1).max(3650).default(90),
  runHistoryDays: z.int().min(1).max(3650).default(90),
  aiSearch: z.boolean().default(true),
  gitAutoFetch: z.boolean().default(true),
  learnMode: z.boolean().default(false),
  explorerWidth: z
    .int()
    .min(EXPLORER_WIDTH_MIN)
    .max(EXPLORER_WIDTH_MAX)
    .default(EXPLORER_WIDTH_DEFAULT),
  /** The download of the AI model was started by itself once (on the first opening of the module explorer): not again. */
  aiModelOffered: z.boolean().default(false),
  recentProjects: z.array(z.string()).max(MAX_RECENT_PROJECTS).default([]),
  lastProject: z.string().optional(),
  windowBounds: bounds.optional(),
})
export type StoredSettings = z.infer<typeof settingsSchema>

export function defaultSettings(): StoredSettings {
  return settingsSchema.parse({ schemaVersion: SETTINGS_SCHEMA_VERSION })
}

/**
 * Brings an older file to the current format. There is only version 1 so far; a file of an
 * older version is upgraded here step by step, a file of a newer version is not understood.
 */
function migrate(raw: unknown): unknown {
  return raw
}

/**
 * Settings as JSON in the app's data folder. Reading never fails: a missing, unreadable or
 * invalid file gives the defaults, and an invalid one is kept as `.broken` instead of being
 * overwritten, so a hand edit is not lost. Writing is atomic (temp file, then rename).
 */
export class SettingsStore {
  private current: StoredSettings = defaultSettings()
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly file: string) {}

  async load(): Promise<StoredSettings> {
    let text: string
    try {
      text = await readFile(this.file, 'utf8')
    } catch {
      this.current = defaultSettings()
      return this.current
    }

    const parsed = settingsSchema.safeParse(this.parseJson(text))
    if (parsed.success) {
      this.current = parsed.data
    } else {
      await rename(this.file, `${this.file}.broken`).catch(() => undefined)
      this.current = defaultSettings()
    }
    return this.current
  }

  private parseJson(text: string): unknown {
    try {
      return migrate(JSON.parse(text))
    } catch {
      return undefined
    }
  }

  get(): StoredSettings {
    return this.current
  }

  /** Changes settings and writes them. Resolves when the file is on disk. */
  async update(patch: Partial<Omit<StoredSettings, 'schemaVersion'>>): Promise<StoredSettings> {
    const next = settingsSchema.parse({ ...this.current, ...patch })
    this.current = next
    // What is written is the newest state at the time of writing, so a slow earlier write can
    // never put older values on disk after a newer one.
    this.writing = this.writing.then(async () => {
      await mkdir(dirname(this.file), { recursive: true })
      const temp = `${this.file}.tmp`
      await writeFile(temp, this.serialise(), 'utf8')
      await rename(temp, this.file)
    })
    await this.writing
    return next
  }

  /**
   * Like `update`, but blocks until the file is written. For the moment the window closes: an
   * asynchronous write may not finish before the app exits.
   */
  updateSync(patch: Partial<Omit<StoredSettings, 'schemaVersion'>>): void {
    this.current = settingsSchema.parse({ ...this.current, ...patch })
    mkdirSync(dirname(this.file), { recursive: true })
    const temp = `${this.file}.tmp`
    writeFileSync(temp, this.serialise(), 'utf8')
    renameSync(temp, this.file)
  }

  private serialise(): string {
    return `${JSON.stringify(this.current, null, 2)}\n`
  }
}
