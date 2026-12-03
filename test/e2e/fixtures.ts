import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test as base, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

const projectRoot = resolve(import.meta.dirname, '../..')

export interface AppFixtures {
  /** The running Electron app, started with its own empty userData folder. */
  app: ElectronApplication
  /** The main window. */
  window: Page
  /** The userData folder of this app instance. */
  userDataDir: string
}

/**
 * Starts the built app (out/) for one test. Each test gets a fresh userData folder,
 * so settings and caches never leak between tests or into the developer's own profile.
 */
export async function launchApp(
  userDataDir: string,
  extraEnv: Record<string, string> = {},
): Promise<ElectronApplication> {
  return electron.launch({
    // The sandbox stays on in tests too; CI enables user namespaces for it (.github/workflows/ci.yml).
    args: ['.'],
    cwd: projectRoot,
    env: {
      ...process.env,
      PLAYWERK_USER_DATA_DIR: userDataDir,
      // The install dialog would cover the page in every test; its own test turns it back on.
      PLAYWERK_TEST_NO_INSTALL_PROMPT: '1',
      ...extraEnv,
    },
  })
}

export const test = base.extend<AppFixtures>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires the destructuring pattern
  userDataDir: async ({}, use) => {
    const dir = await mkdtemp(join(tmpdir(), 'playwerk-e2e-'))
    await use(dir)
    await rm(dir, { recursive: true, force: true })
  },

  app: async ({ userDataDir }, use) => {
    const app = await launchApp(userDataDir)
    await use(app)
    await app.close()
  },

  window: async ({ app }, use, testInfo) => {
    const window = await app.firstWindow()
    await window.waitForLoadState('domcontentloaded')
    await use(window)
    if (testInfo.status !== testInfo.expectedStatus) {
      // A hidden or crashed window cannot be captured; keep the original error visible.
      const screenshot = await window.screenshot().catch(() => null)
      if (screenshot)
        await testInfo.attach('window', { body: screenshot, contentType: 'image/png' })
    }
  },
})

export { expect } from '@playwright/test'
