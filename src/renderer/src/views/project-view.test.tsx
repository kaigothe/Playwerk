import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ProjectInfo } from '@shared/project'
import { useProjectStore } from '@renderer/stores/project-store'
import { ProjectView } from './project-view'

const facts = {
  hasAnsibleCfg: true,
  inventories: ['inventory'],
  hasPlaybooksDir: true,
  hasRolesDir: true,
  hasCollectionsRequirements: false,
}
const base: ProjectInfo = {
  path: '/work/demo',
  name: 'demo',
  looksLikeAnsible: true,
  facts,
  config: { status: 'none' },
}

function show(
  project: ProjectInfo | null,
  recent = [] as { path: string; name: string; exists: boolean }[],
) {
  useProjectStore.setState({ project, recent, loaded: true, error: undefined })
  render(<ProjectView />)
}

describe('ProjectView', () => {
  beforeEach(() => {
    useProjectStore.setState({ project: null, recent: [], loaded: false, error: undefined })
  })

  it('welcomes the user without a project, with the ways to open one', () => {
    show(null)
    expect(screen.getByText('Was bei jedem Server ankommt – und woher es kommt.')).toBeVisible()
    expect(screen.getByRole('button', { name: /Projekt öffnen/ })).toBeVisible()
    expect(screen.getByText('oder einen Ordner hierher ziehen')).toBeVisible()
  })

  it('opens the system folder dialog', async () => {
    const open = vi
      .spyOn(window.playwerk.project, 'open')
      .mockResolvedValue({ ok: true, value: base })
    show(null)
    await userEvent.setup().click(screen.getByRole('button', { name: /Projekt öffnen/ }))
    expect(open).toHaveBeenCalledOnce()
    expect(await screen.findByTestId('project-details')).toBeVisible()
  })

  it('changes nothing when the dialog is cancelled', async () => {
    vi.spyOn(window.playwerk.project, 'open').mockResolvedValue({ ok: true, value: null })
    show(null)
    await userEvent.setup().click(screen.getByRole('button', { name: /Projekt öffnen/ }))
    expect(screen.queryByTestId('project-details')).not.toBeInTheDocument()
    expect(screen.queryByTestId('project-error')).not.toBeInTheDocument()
  })

  it('shows what was found in the project', () => {
    show(base)
    const details = screen.getByTestId('project-details')
    expect(within(details).getByRole('heading', { name: 'demo' })).toBeVisible()
    expect(within(details).getByText('/work/demo')).toBeVisible()
    expect(within(details).getByText('ansible.cfg')).toBeVisible()
    expect(within(details).getByText('inventory')).toBeVisible()
    expect(within(details).getByText('collections/requirements.yml')).toBeVisible()
    expect(screen.queryByTestId('not-ansible-hint')).not.toBeInTheDocument()
  })

  it('warns when the folder does not look like an Ansible project, but shows it anyway', () => {
    show({
      ...base,
      looksLikeAnsible: false,
      facts: {
        hasAnsibleCfg: false,
        inventories: [],
        hasPlaybooksDir: false,
        hasRolesDir: false,
        hasCollectionsRequirements: false,
      },
    })
    expect(screen.getByTestId('not-ansible-hint')).toHaveTextContent(
      'sieht nicht nach einem Ansible-Projekt aus',
    )
    expect(screen.getByTestId('project-details')).toBeVisible()
  })

  it('shows the values of a valid project file', () => {
    show({
      ...base,
      config: {
        status: 'ok',
        config: {
          version: 1,
          inventory: 'inventory/hosts.yml',
          vaultIds: ['dev', 'prod'],
          environments: [],
        },
      },
    })
    const config = screen.getByTestId('config-ok')
    expect(config).toHaveTextContent('inventory/hosts.yml')
    expect(config).toHaveTextContent('dev, prod')
  })

  it.each([
    ['json-syntax', 'kein gültiges JSON', 'line 2: Unexpected end'],
    ['schema', 'stimmt etwas nicht', 'inventory: must be a relative path'],
    ['unsupported-version', 'neuere Playwerk-Version', '2'],
  ] as const)(
    'explains an invalid project file (%s) in plain words and shows the detail',
    (error, text, detail) => {
      show({ ...base, config: { status: 'invalid', error, detail } })
      const box = screen.getByTestId('config-error')
      expect(box).toHaveTextContent(text)
      expect(box).toHaveTextContent(detail)
    },
  )

  it('lists recent projects and opens one on click, but not the open one or a missing one', async () => {
    const openPath = vi
      .spyOn(window.playwerk.project, 'openPath')
      .mockResolvedValue({ ok: true, value: { ...base, path: '/work/other', name: 'other' } })
    show(base, [
      { path: '/work/demo', name: 'demo', exists: true },
      { path: '/work/other', name: 'other', exists: true },
      { path: '/work/gone', name: 'gone', exists: false },
    ])
    const recent = screen.getByRole('heading', { name: 'Zuletzt geöffnet' }).parentElement!
    expect(within(recent).queryByText('demo')).not.toBeInTheDocument()
    expect(within(recent).getByText(/Ordner nicht mehr vorhanden/)).toBeVisible()
    expect(within(recent).getByRole('button', { name: /gone/ })).toBeDisabled()

    await userEvent.setup().click(within(recent).getByRole('button', { name: /other/ }))
    expect(openPath).toHaveBeenCalledWith({ path: '/work/other' })
  })

  it('shows a translated message when opening fails', async () => {
    vi.spyOn(window.playwerk.project, 'openPath').mockResolvedValue({
      ok: false,
      error: { code: 'not-found', message: 'x' },
    })
    show(null, [{ path: '/work/other', name: 'other', exists: true }])
    await userEvent.setup().click(screen.getByRole('button', { name: /other/ }))
    expect(await screen.findByTestId('project-error')).toHaveTextContent('Nicht gefunden.')
  })

  it('closes the project', async () => {
    const close = vi.spyOn(window.playwerk.project, 'close')
    show(base)
    await userEvent.setup().click(screen.getByRole('button', { name: /Projekt schließen/ }))
    expect(close).toHaveBeenCalledOnce()
  })
})

describe('ProjectView: create project', () => {
  beforeEach(() => {
    useProjectStore.setState({ project: null, recent: [], loaded: true, error: undefined })
  })

  it('creates a project with the name, the place and the first role', async () => {
    vi.spyOn(window.playwerk.project, 'chooseParent').mockResolvedValue({
      ok: true,
      value: '/work',
    })
    const create = vi
      .spyOn(window.playwerk.project, 'create')
      .mockResolvedValue({ ok: true, value: base })
    render(<ProjectView />)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: /Projekt erstellen/ }))
    const dialog = screen.getByTestId('create-project-dialog')
    const submit = within(dialog).getByRole('button', { name: 'Erstellen' })
    expect(submit).toBeDisabled()

    await user.type(within(dialog).getByLabelText(/Projektname/), 'demo')
    await user.type(within(dialog).getByLabelText(/ersten Rolle/), 'webserver')
    await user.click(within(dialog).getByRole('button', { name: /Auswählen/ }))
    expect(await within(dialog).findByText('/work')).toBeVisible()
    await user.click(submit)

    expect(create).toHaveBeenCalledWith({ parent: '/work', name: 'demo', role: 'webserver' })
    expect(await screen.findByTestId('project-details')).toBeVisible()
    expect(screen.queryByTestId('create-project-dialog')).not.toBeInTheDocument()
  })

  it('refuses a role name with a hyphen before asking the main process', async () => {
    render(<ProjectView />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /Projekt erstellen/ }))
    const dialog = screen.getByTestId('create-project-dialog')
    await user.type(within(dialog).getByLabelText(/ersten Rolle/), 'web-server')
    expect(within(dialog).getByText(/nur Buchstaben, Ziffern und Unterstriche/)).toBeVisible()
    expect(within(dialog).getByRole('button', { name: 'Erstellen' })).toBeDisabled()
  })

  it('stays open and explains when the folder exists', async () => {
    vi.spyOn(window.playwerk.project, 'chooseParent').mockResolvedValue({ ok: true, value: '/w' })
    vi.spyOn(window.playwerk.project, 'create').mockResolvedValue({
      ok: false,
      error: { code: 'exists', message: 'x' },
    })
    render(<ProjectView />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /Projekt erstellen/ }))
    const dialog = screen.getByTestId('create-project-dialog')
    await user.type(within(dialog).getByLabelText(/Projektname/), 'demo')
    await user.type(within(dialog).getByLabelText(/ersten Rolle/), 'r')
    await user.click(within(dialog).getByRole('button', { name: /Auswählen/ }))
    await within(dialog).findByText('/w')
    await user.click(within(dialog).getByRole('button', { name: 'Erstellen' }))
    expect(await within(dialog).findByTestId('create-error')).toHaveTextContent(
      'schon eine Datei oder einen Ordner',
    )
  })
})
