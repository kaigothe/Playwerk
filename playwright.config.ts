import { defineConfig } from '@playwright/test'

const isCI = Boolean(process.env['CI'])

/** E2E tests drive the built Electron app (`npm run test:e2e` builds first). */
export default defineConfig({
  testDir: 'test/e2e',
  outputDir: 'test-results',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // One Electron instance at a time keeps memory measurements meaningful.
  workers: 1,
  fullyParallel: false,
  forbidOnly: isCI,
  // One retry everywhere: starting Electron sometimes stalls before the app prints anything
  // (seen on a heavily loaded Mac and on CI runners); a second start works.
  retries: 1,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
})
