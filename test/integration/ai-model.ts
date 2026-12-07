import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { BEKKO_A8M } from '../../src/main/ai/model'
import { ModelStore } from '../../src/main/ai/store'
import { repoRoot } from './helpers'

/**
 * The real model for the tests: from `PLAYWERK_TEST_AI_MODEL_DIR` if set, else downloaded once into
 * `test/.cache/ai-model` (the CI keeps that folder between runs). `undefined` without a network.
 */
export const aiModelDir =
  process.env['PLAYWERK_TEST_AI_MODEL_DIR'] ?? resolve(repoRoot, 'test/.cache/ai-model')

export async function ensureAiModel(): Promise<string | undefined> {
  const store = new ModelStore(aiModelDir, BEKKO_A8M)
  if (await store.isReady()) return aiModelDir
  try {
    await mkdir(aiModelDir, { recursive: true })
    await store.download(() => undefined)
    return aiModelDir
  } catch {
    return undefined
  }
}
