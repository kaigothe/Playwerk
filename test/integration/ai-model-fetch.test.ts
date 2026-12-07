import { expect, it } from 'vitest'
import { aiModelDir, ensureAiModel } from './ai-model'

/** Only makes sure the real model is on disk (for the CI step before the E2E tests): `npm run test:ai-model`. */
it('has the model on disk', async () => {
  expect(await ensureAiModel(), `no model in ${aiModelDir}`).toBeTruthy()
}, 600_000)
