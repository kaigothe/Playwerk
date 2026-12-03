import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, join, normalize } from 'node:path'
import { parse, YAMLParseError } from 'yaml'
import { z } from 'zod'
import type { ProjectConfigState } from '@shared/project'

export const CONFIG_FILE = 'playwerk.yml'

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
  vault_ids: z.array(vaultId).default([]),
})

/** `playwerk.yml` text → state. Pure; the file reading is in `readProjectConfig`. */
export function parseProjectConfig(text: string): ProjectConfigState {
  let raw: unknown
  try {
    raw = parse(text)
  } catch (error) {
    if (error instanceof YAMLParseError) {
      const line = error.linePos?.[0]?.line
      return {
        status: 'invalid',
        error: 'yaml-syntax',
        detail:
          line === undefined ? error.message : `line ${line}: ${error.message.split('\n')[0]}`,
      }
    }
    return { status: 'invalid', error: 'yaml-syntax', detail: 'unreadable YAML' }
  }

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { status: 'invalid', error: 'schema', detail: 'the file must contain key: value pairs' }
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
      vaultIds: parsed.data.vault_ids,
    },
  }
}

/** Reads `playwerk.yml` from a project folder; a missing file is fine, a broken one is reported. */
export async function readProjectConfig(folder: string): Promise<ProjectConfigState> {
  const path = join(folder, CONFIG_FILE)
  try {
    const info = await stat(path)
    if (!info.isFile()) return { status: 'none' }
    if (info.size > MAX_CONFIG_BYTES) {
      return { status: 'invalid', error: 'schema', detail: 'the file is too large' }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { status: 'none' }
    return { status: 'invalid', error: 'unreadable', detail: (error as Error).message }
  }

  try {
    return parseProjectConfig(await readFile(path, 'utf8'))
  } catch (error) {
    return { status: 'invalid', error: 'unreadable', detail: (error as Error).message }
  }
}
