import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, join, normalize } from 'node:path'
import { z } from 'zod'
import type { ProjectConfigState } from '@shared/project'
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

// Unknown keys are kept out of the result but do not fail: a newer app may write more.
const configSchema = z.object({
  version: z.literal(1),
  inventory: relativeInsideProject.optional(),
  vaultIds: z.array(vaultId).default([]),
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
