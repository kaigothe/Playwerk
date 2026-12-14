import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test as base, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

/** Output of each launched app (stdout and stderr). */
const appOutput = new WeakMap<ElectronApplication, string>()

const projectRoot = resolve(import.meta.dirname, '../..')

export interface AppFixtures {
  /** The running Electron app, started with its own empty userData folder. */
  app: ElectronApplication
  /** The main window. */
  window: Page
  /** The userData folder of this app instance. */
  userDataDir: string
}

/** Everything the app printed to stdout and stderr so far. */
export function outputOf(app: ElectronApplication): string {
  return appOutput.get(app) ?? ''
}

/**
 * Starts the built app (out/) for one test. Each test gets a fresh userData folder,
 * so settings and caches never leak between tests or into the developer's own profile.
 */
export async function launchApp(
  userDataDir: string,
  extraEnv: Record<string, string> = {},
): Promise<ElectronApplication> {
  const app = await electron.launch({
    // The sandbox stays on in tests too; CI enables user namespaces for it (.github/workflows/ci.yml).
    args: ['.'],
    cwd: projectRoot,
    env: {
      ...process.env,
      PLAYWERK_USER_DATA_DIR: userDataDir,
      PLAYWERK_TEST_EXAMPLE_PARENT: join(userDataDir, 'examples'),
      // The install dialog would cover the page in every test; its own test turns it back on.
      PLAYWERK_TEST_NO_INSTALL_PROMPT: '1',
      ...extraEnv,
    },
  })
  // What the app prints is kept, so that a window that never appears can be explained.
  let output = ''
  const collect = (chunk: Buffer) => appOutput.set(app, (output += chunk.toString()))
  app.process().stdout?.on('data', collect)
  app.process().stderr?.on('data', collect)
  return app
}

export const test = base.extend<AppFixtures>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires the destructuring pattern
  userDataDir: async ({}, use) => {
    const dir = await mkdtemp(join(tmpdir(), 'playwerk-e2e-'))
    await use(dir)
    await rm(dir, { recursive: true, force: true })
  },

  app: async ({ userDataDir }, use, testInfo) => {
    const app = await launchApp(userDataDir)
    await use(app)
    // A test may end with unsaved changes; the real "discard changes?" dialog would then wait
    // for a click that never comes. Answer it with "discard".
    await app
      .evaluate(({ dialog }) => {
        dialog.showMessageBoxSync = () => 1
      })
      .catch(() => undefined)
    const output = appOutput.get(app)
    if (testInfo.status !== testInfo.expectedStatus && output) {
      await testInfo.attach('app-output', { body: output, contentType: 'text/plain' })
    }
    await app.close()
  },

  window: async ({ app }, use, testInfo) => {
    const window = await app.firstWindow().catch((error: unknown) => {
      throw new Error(
        `${error instanceof Error ? error.message : String(error)}\n--- app output ---\n${appOutput.get(app) ?? '(none)'}`,
      )
    })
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

/**
 * Opens a folder as the project, as if the user had chosen it. The native folder dialog cannot
 * be driven from a test, so this goes through the same main-process call the dialog uses, and
 * reloads the page so that it shows what the main process now holds.
 */
export async function openProject(page: Page, folder: string): Promise<void> {
  const result = await page.evaluate((path) => window.playwerk.project.openPath({ path }), folder)
  if (!result.ok) throw new Error(`Could not open ${folder}: ${result.error.code}`)
  await page.reload()
  await page.waitForLoadState('domcontentloaded')
}

/** Shows the settings area, with the given category open (general is open at the start). */
export async function goToSettings(page: Page, category?: string): Promise<void> {
  await page.getByRole('button', { name: 'Einstellungen' }).click()
  if (category) await page.getByTestId(`settings-category-${category}`).click()
}

export { expect } from '@playwright/test'
