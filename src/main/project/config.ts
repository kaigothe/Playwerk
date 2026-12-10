import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, join, normalize } from 'node:path'
import { z } from 'zod'
import {
  DRIFT_INTERVAL_DEFAULT_MINUTES,
  DRIFT_INTERVAL_MAX_MINUTES,
  DRIFT_INTERVAL_MIN_MINUTES,
  MAX_DRIFT_CHECKS,
  type DriftConfig,
  environmentColors,
  MAX_ENVIRONMENTS,
  type ProjectConfigState,
  type ProjectEnvironment,
} from '@shared/project'
import { CLEANUP_KINDS, type CleanupIgnore } from '@shared/cleanup'
import { findJsonError } from './json-error'

/** The project's own settings, in the repository. Optional; its folder also holds later settings. */
export const CONFIG_FOLDER = '.playwerk'
export const CONFIG_FILE = `${CONFIG_FOLDER}/project.json`

/** A config file is a few lines; anything bigger is not one. */
const MAX_CONFIG_BYTES = 256 * 1024

/** A path inside the project: relative, no `..`. The file is committed, so it is untrusted. */
const relativeInsideProject = z
  .string()
  .min(1)
  .refine((value) => !isAbsolute(value), 'must be a relative path')
  .refine(
    (value) => !normalize(value).split(/[\\/]/).includes('..'),
    'must stay inside the project folder',
  )

const vaultId = z.string().regex(/^[A-Za-z0-9_.-]+$/, 'may only contain letters, digits, _ . -')

const environmentSchema = z.object({
  name: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,39}$/, 'may only contain letters, digits, space, _ . -'),
  groups: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'is not a group name')).max(100),
  color: z.enum(environmentColors),
  protection: z.enum(['none', 'high']).default('none'),
})

const environmentsSchema = z
  .array(environmentSchema)
  .max(MAX_ENVIRONMENTS)
  .refine(
    (list) => new Set(list.map((entry) => entry.name.toLowerCase())).size === list.length,
    'names must be different',
  )

export const MAX_MONITORED_HOSTS = 200
const monitoredHostsSchema = z
  .array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,254}$/, 'is not a host name'))
  .max(MAX_MONITORED_HOSTS)

const driftSchema = z.object({
  checks: z
    .array(
      z.object({
        playbook: relativeInsideProject,
        limit: z
          .string()
          .regex(/^[A-Za-z0-9_.:,!&*[\]-]{1,500}$/, 'is not a host pattern')
          .optional(),
        inventory: relativeInsideProject.optional(),
      }),
    )
    .max(MAX_DRIFT_CHECKS)
    .default([]),
  intervalMinutes: z
    .int()
    .min(DRIFT_INTERVAL_MIN_MINUTES)
    .max(DRIFT_INTERVAL_MAX_MINUTES)
    .default(DRIFT_INTERVAL_DEFAULT_MINUTES),
})

const cleanupIgnoreSchema = z
  .array(
    z
      .object({
        kind: z.enum(CLEANUP_KINDS),
        name: z.string().min(1).max(256).optional(),
        path: relativeInsideProject.optional(),
        reason: z.string().min(3).max(500),
      })
      .refine(
        (entry) => entry.name !== undefined || entry.path !== undefined,
        'needs a name or a path',
      ),
  )
  .max(500)

const cleanupSchema = z.object({ ignore: cleanupIgnoreSchema.default([]) })

// Unknown keys are kept out of the result but do not fail: a newer app may write more.
const configSchema = z.object({
  version: z.literal(1),
  inventory: relativeInsideProject.optional(),
  vaultIds: z.array(vaultId).default([]),
  environments: environmentsSchema.default([]),
  monitoredHosts: monitoredHostsSchema.default([]),
  drift: driftSchema.optional(),
  cleanup: cleanupSchema.optional(),
})

/**
 * What is wrong with JSON text, as "line N: message". The place comes from our own reading of
 * the text (json-error.ts), because the engine's message does not always say where; when that
 * finds nothing, the engine's own message is all there is.
 */
export function describeSyntaxError(text: string, error: unknown): string {
  const found = findJsonError(text)
  if (found) return `line ${found.line}: ${found.message}`
  return error instanceof Error ? error.message : 'unreadable JSON'
}

/** `.playwerk/project.json` text → state. Pure; the file reading is in `readProjectConfig`. */
export function parseProjectConfig(text: string): ProjectConfigState {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return { status: 'invalid', error: 'json-syntax', detail: describeSyntaxError(text, error) }
  }

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { status: 'invalid', error: 'schema', detail: 'the file must contain a JSON object' }
  }

  const version = (raw as { version?: unknown }).version
  if (typeof version === 'number' && version > 1) {
    return { status: 'invalid', error: 'unsupported-version', detail: String(version) }
  }

  const parsed = configSchema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const key = issue?.path.join('.') || 'version'
    return {
      status: 'invalid',
      error: 'schema',
      detail: `${key}: ${issue?.message ?? 'invalid'}`,
    }
  }

  return {
    status: 'ok',
    config: {
      version: 1,
      ...(parsed.data.inventory !== undefined && { inventory: parsed.data.inventory }),
      vaultIds: parsed.data.vaultIds,
      environments: parsed.data.environments,
      ...(parsed.data.monitoredHosts.length > 0 && {
        monitoredHosts: parsed.data.monitoredHosts,
      }),
      ...(parsed.data.cleanup &&
        parsed.data.cleanup.ignore.length > 0 && {
          cleanup: {
            ignore: parsed.data.cleanup.ignore.map((entry): CleanupIgnore => ({
              kind: entry.kind,
              ...(entry.name !== undefined && { name: entry.name }),
              ...(entry.path !== undefined && { path: entry.path }),
              reason: entry.reason,
            })),
          },
        }),
      ...(parsed.data.drift &&
        parsed.data.drift.checks.length > 0 && {
          drift: {
            checks: parsed.data.drift.checks.map((check) => ({
              playbook: check.playbook,
              ...(check.limit !== undefined && { limit: check.limit }),
              ...(check.inventory !== undefined && { inventory: check.inventory }),
            })),
            intervalMinutes: parsed.data.drift.intervalMinutes,
          },
        }),
    },
  }
}

/** Reads the project file from a project folder; a missing file is fine, a broken one is reported. */
export async function readProjectConfig(folder: string): Promise<ProjectConfigState> {
  const path = join(folder, CONFIG_FOLDER, 'project.json')
  try {
    const info = await stat(path)
    if (!info.isFile()) return { status: 'none' }
    if (info.size > MAX_CONFIG_BYTES) {
      return { status: 'invalid', error: 'schema', detail: 'the file is too large' }
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    // No such file, or `.playwerk` is not a folder: there is no project file.
    if (code === 'ENOENT' || code === 'ENOTDIR') return { status: 'none' }
    return { status: 'invalid', error: 'unreadable', detail: (error as Error).message }
  }

  try {
    return parseProjectConfig(await readFile(path, 'utf8'))
  } catch (error) {
    return { status: 'invalid', error: 'unreadable', detail: (error as Error).message }
  }
}

export class ConfigWriteError extends Error {
  constructor(
    readonly reason:
      | 'invalid-environments'
      | 'invalid-hosts'
      | 'invalid-drift'
      | 'invalid-cleanup'
      | 'invalid-config-file',
    message: string,
  ) {
    super(message)
  }
}

function configObject(existing: string | undefined): Record<string, unknown> {
  if (existing === undefined || existing.trim() === '') return { version: 1 }
  let parsed: unknown
  try {
    parsed = JSON.parse(existing)
  } catch {
    throw new ConfigWriteError('invalid-config-file', 'the file is not valid JSON')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ConfigWriteError('invalid-config-file', 'the file must contain a JSON object')
  }
  return parsed as Record<string, unknown>
}

/**
 * The text of `.playwerk/project.json` with new environments. Everything else in the file stays
 * (also what a newer app wrote); a file that is not JSON is not touched.
 */
export function withEnvironments(
  existing: string | undefined,
  environments: ProjectEnvironment[],
): string {
  const checked = environmentsSchema.safeParse(environments)
  if (!checked.success) {
    throw new ConfigWriteError(
      'invalid-environments',
      checked.error.issues[0]?.message ?? 'invalid',
    )
  }
  const next = { ...configObject(existing), version: 1, environments: checked.data }
  if (checked.data.length === 0) delete (next as Record<string, unknown>)['environments']
  return `${JSON.stringify(next, null, 2)}\n`
}

/** The same for the servers whose load is measured; an empty list removes the key. */
export function withMonitoredHosts(existing: string | undefined, hosts: string[]): string {
  const checked = monitoredHostsSchema.safeParse([...new Set(hosts)])
  if (!checked.success)
    throw new ConfigWriteError('invalid-hosts', checked.error.issues[0]?.message ?? 'invalid')
  const next = { ...configObject(existing), version: 1, monitoredHosts: checked.data }
  if (checked.data.length === 0) delete (next as Record<string, unknown>)['monitoredHosts']
  return `${JSON.stringify(next, null, 2)}\n`
}

/** The same for the drift checks; an empty list removes the key. */
export function withDrift(existing: string | undefined, drift: DriftConfig): string {
  const checked = driftSchema.safeParse(drift)
  if (!checked.success)
    throw new ConfigWriteError('invalid-drift', checked.error.issues[0]?.message ?? 'invalid')
  const next = { ...configObject(existing), version: 1, drift: checked.data }
  if (checked.data.checks.length === 0) delete (next as Record<string, unknown>)['drift']
  return `${JSON.stringify(next, null, 2)}\n`
}

/** The same for the exceptions of the clean-up report; an empty list removes the key. */
export function withCleanupIgnore(existing: string | undefined, ignore: CleanupIgnore[]): string {
  const checked = cleanupIgnoreSchema.safeParse(ignore)
  if (!checked.success)
    throw new ConfigWriteError('invalid-cleanup', checked.error.issues[0]?.message ?? 'invalid')
  const next = { ...configObject(existing), version: 1, cleanup: { ignore: checked.data } }
  if (checked.data.length === 0) delete (next as Record<string, unknown>)['cleanup']
  return `${JSON.stringify(next, null, 2)}\n`
}
