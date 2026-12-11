import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { maskSecrets } from '../log'

/*
 * Local crash reports (M5-09.5). When a part of the app dies (the window's renderer, a helper
 * process, an error nobody caught), a text file is written to the app's data folder. Nothing is
 * sent anywhere: the user decides whether to attach the file to an issue. The text has no project
 * paths, no vault values and no home folder name (`maskSecrets`, `~`).
 */

export type CrashKind = 'renderer' | 'child-process' | 'uncaught-exception' | 'unhandled-rejection'

export interface CrashEntry {
  kind: CrashKind
  /** Electron's reason (`crashed`, `oom`, …) or the error's name. */
  reason: string
  /** The error's stack or a short note. */
  detail?: string
  exitCode?: number
  /** For a helper process: GPU, Utility, … and its name. */
  processType?: string
}

export interface CrashContext {
  version: string
  electron: string
  platform: string
  arch: string
  /** The user's home folder, replaced by `~` in the text. */
  home: string
}

export const MAX_REPORTS = 20
const MAX_DETAIL = 8000

/** What goes into the file. Pure. */
export function formatCrashReport(entry: CrashEntry, context: CrashContext, now: Date): string {
  const clean = (text: string): string => {
    const masked = maskSecrets(text)
    return context.home === '' ? masked : masked.split(context.home).join('~')
  }
  const lines = [
    'Playwerk crash report',
    `Time: ${now.toISOString()}`,
    `Version: ${context.version} (Electron ${context.electron}, ${context.platform} ${context.arch})`,
    `Kind: ${entry.kind}`,
    `Reason: ${clean(entry.reason)}`,
    ...(entry.processType !== undefined ? [`Process: ${clean(entry.processType)}`] : []),
    ...(entry.exitCode !== undefined ? [`Exit code: ${entry.exitCode}`] : []),
    ...(entry.detail ? ['', clean(entry.detail.slice(0, MAX_DETAIL))] : []),
    '',
    'This file stays on this computer. Attach it to an issue only if you want to, after reading it.',
    '',
  ]
  return lines.join('\n')
}

/** Writes the report into `dir` and keeps the newest `MAX_REPORTS`. Returns the file's path. */
export async function writeCrashReport(
  dir: string,
  entry: CrashEntry,
  context: CrashContext,
  now: Date = new Date(),
): Promise<string> {
  await mkdir(dir, { recursive: true })
  const stamp = now
    .toISOString()
    .replaceAll(':', '-')
    .replace(/\.\d+Z$/, 'Z')
  const path = join(dir, `crash-${stamp}-${entry.kind}.txt`)
  await writeFile(path, formatCrashReport(entry, context, now), { flag: 'a', mode: 0o600 })
  const names = (await readdir(dir)).filter((name) => /^crash-.*\.txt$/.test(name)).sort()
  for (const old of names.slice(0, Math.max(0, names.length - MAX_REPORTS)))
    await rm(join(dir, old), { force: true })
  return path
}

/** Reloading a crashed window is fine now and then, but not in a loop. */
export class ReloadLimiter {
  private times: number[] = []

  constructor(
    private readonly max = 3,
    private readonly windowMs = 60_000,
  ) {}

  /** True when another reload is allowed now (and counts it). */
  allow(now = Date.now()): boolean {
    this.times = this.times.filter((time) => now - time < this.windowMs)
    if (this.times.length >= this.max) return false
    this.times.push(now)
    return true
  }
}
