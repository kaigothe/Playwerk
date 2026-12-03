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
  retries: isCI ? 1 : 0,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
})
