import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, goToSettings, launchApp, openProject, test } from './fixtures'

const fixtureProject = resolve(import.meta.dirname, '../fixtures/projekt-basis')

async function tempFolder(name: string): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), 'playwerk-e2e-project-'))
  const folder = join(parent, name)
  await mkdir(folder)
  return folder
}

test('a project that is open comes back after a restart', async ({ app, window, userDataDir }) => {
  await expect(window.getByTestId('status-project')).toHaveText('Kein Projekt geöffnet')

  await openProject(window, fixtureProject)
  await expect(window.getByTestId('project-details')).toContainText('projekt-basis')
  await expect(window.getByTestId('status-project')).toHaveText('Projekt: projekt-basis')
  await expect(window.getByTestId('not-ansible-hint')).toHaveCount(0)

  await app.close()
  const again = await launchApp(userDataDir)
  try {
    const page = await again.firstWindow()
    await expect(page.getByTestId('project-details')).toContainText('projekt-basis')
    await expect(page.getByTestId('status-project')).toHaveText('Projekt: projekt-basis')
  } finally {
    await again.close()
  }
})

test('closing the project means none opens at the next start', async ({
  app,
  window,
  userDataDir,
}) => {
  await openProject(window, fixtureProject)
  await window.getByRole('button', { name: /Projekt schließen/ }).click()
  await expect(window.getByTestId('status-project')).toHaveText('Kein Projekt geöffnet')

  await app.close()
  const again = await launchApp(userDataDir)
  try {
    const page = await again.firstWindow()
    await expect(page.getByTestId('status-project')).toHaveText('Kein Projekt geöffnet')
    // It is still in the recent list.
    await expect(page.getByRole('button', { name: /projekt-basis/ })).toBeVisible()
  } finally {
    await again.close()
  }
})

test('the status bar says that the tools run locally', async ({ window }) => {
  await expect(window.getByTestId('status-controller')).toHaveText('Controller: lokal')
})

test('a folder without Ansible content is opened with a hint', async ({ window }) => {
  await openProject(window, await tempFolder('leer'))
  await expect(window.getByTestId('project-details')).toContainText('leer')
  await expect(window.getByTestId('not-ansible-hint')).toBeVisible()
})

test('an invalid .playwerk/project.json is explained', async ({ window }) => {
  const folder = await tempFolder('kaputt')
  await mkdir(join(folder, '.playwerk'))
  await writeFile(
    join(folder, '.playwerk/project.json'),
    '{\n  "version": 1,\n  "inventory": ,\n}\n',
  )
  await openProject(window, folder)
  await expect(window.getByTestId('config-error')).toContainText('kein gültiges JSON')
  await expect(window.getByTestId('config-error')).toContainText('line 3')
})

test('a valid .playwerk/project.json shows its values', async ({ window }) => {
  const folder = await tempFolder('mit-config')
  await mkdir(join(folder, '.playwerk'))
  await writeFile(
    join(folder, '.playwerk/project.json'),
    JSON.stringify({ version: 1, inventory: 'inventory/hosts.yml', vaultIds: ['dev', 'prod'] }),
  )
  await openProject(window, folder)
  await expect(window.getByTestId('config-ok')).toContainText('inventory/hosts.yml')
  await expect(window.getByTestId('config-ok')).toContainText('dev, prod')
  await expect(window.getByTestId('not-ansible-hint')).toHaveCount(0)
})

test('recent projects are listed, newest first, and can be opened again', async ({ window }) => {
  const first = await tempFolder('erstes')
  const second = await tempFolder('zweites')
  await openProject(window, first)
  await openProject(window, second)

  await expect(window.getByTestId('project-details')).toContainText('zweites')
  const recent = window.getByRole('button', { name: /erstes/ })
  await expect(recent).toBeVisible()
  await recent.click()
  await expect(window.getByTestId('project-details')).toContainText('erstes')
})

test('opening something that is not a folder is refused', async ({ window: page }) => {
  const result = await page.evaluate(() =>
    window.playwerk.project.openPath({ path: '/definitely/not/here' }),
  )
  expect(result).toMatchObject({ ok: false, error: { code: 'not-found' } })
  const relative = await page.evaluate(() => window.playwerk.project.openPath({ path: 'relative' }))
  expect(relative).toMatchObject({ ok: false, error: { code: 'invalid-input' } })
})

test('the theme is remembered across restarts', async ({ app, window, userDataDir }) => {
  await expect(window.locator('html')).toHaveClass(/dark/)
  await window.getByRole('button', { name: 'Helles Design verwenden' }).click()
  await expect(window.locator('html')).not.toHaveClass(/dark/)

  await app.close()
  const again = await launchApp(userDataDir)
  try {
    const page = await again.firstWindow()
    await expect(page.getByTestId('status-project')).toBeVisible()
    await expect(page.locator('html')).not.toHaveClass(/dark/)
  } finally {
    await again.close()
  }
})

test('the window size is remembered across restarts', async ({ app, userDataDir }) => {
  await app.firstWindow()
  // The size the window really has afterwards: the system may limit it to the screen (a CI
  // runner has a small one), and that limited size is what must come back.
  const before = await app.evaluate(async ({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]!
    window.setBounds({ x: 60, y: 60, width: 1010, height: 710 })
    // macOS applies its limits (menu bar, screen height) a moment after setBounds returns.
    await new Promise((resolve) => setTimeout(resolve, 800))
    const { width, height } = window.getBounds()
    return { width, height }
  })
  await app.close()

  const again = await launchApp(userDataDir)
  try {
    await again.firstWindow()
    const size = await again.evaluate(({ BrowserWindow }) => {
      const { width, height } = BrowserWindow.getAllWindows()[0]!.getBounds()
      return { width, height }
    })
    // A window manager may add a few pixels for decorations.
    expect(Math.abs(size.width - before.width)).toBeLessThanOrEqual(4)
    expect(Math.abs(size.height - before.height)).toBeLessThanOrEqual(4)
    // And it is not the default size of a window that remembered nothing.
    expect(size.width < 1280 || size.height < 800).toBe(true)
  } finally {
    await again.close()
  }
})

test.describe('settings', () => {
  test('a folder with Ansible that does not exist is refused', async ({ window }) => {
    await goToSettings(window, 'ansible')
    await window.getByLabel('Ordner mit Ansible').fill('/definitely/not/here')
    await window.getByRole('button', { name: 'Speichern' }).click()
    await expect(window.getByTestId('settings-error')).toContainText('Nicht gefunden.')
  })

  test('a folder with Ansible is saved, searched first, and remembered', async ({
    app,
    window,
    userDataDir,
  }) => {
    const bin = await tempFolder('bin')
    await writeFile(join(bin, 'ansible'), "#!/bin/sh\necho 'ansible [core 9.9.9]'\n", {
      mode: 0o755,
    })

    await goToSettings(window, 'ansible')
    await window.getByLabel('Ordner mit Ansible').fill(bin)
    await window.getByRole('button', { name: 'Speichern' }).click()
    await expect(window.getByRole('button', { name: 'Zurücksetzen' })).toBeVisible()
    await expect(window.getByTestId('tool-ansible')).toContainText('9.9.9')
    await expect(window.getByTestId('tool-ansible')).toContainText(bin)

    await app.close()
    const again = await launchApp(userDataDir)
    try {
      const page = await again.firstWindow()
      await expect(page.getByTestId('status-ansible')).toContainText('9.9.9')
    } finally {
      await again.close()
    }
  })

  test('the language can be switched', async ({ window }) => {
    await goToSettings(window)
    await window.getByRole('radio', { name: 'English' }).click()
    await expect(window.getByRole('heading', { name: 'Settings' })).toBeVisible()
    await expect(window.getByTestId('status-project')).toHaveText('No project open')
  })
})
