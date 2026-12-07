import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { DetailReply, IndexStatus, ModuleEntry, SearchReply } from '@shared/modules'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useModulesStore } from '@renderer/stores/modules-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { ModulesView } from './modules-view'

const copy = {
  name: 'ansible.builtin.copy',
  type: 'module' as const,
  collection: 'ansible.builtin',
  shortDescription: 'Copy files to remote locations',
}
const apt = {
  name: 'ansible.builtin.apt',
  type: 'module' as const,
  collection: 'ansible.builtin',
  shortDescription: 'Manages apt-packages',
}

const reply = (
  hits: ModuleEntry[] = [copy, apt],
  status: IndexStatus = { state: 'ready', count: 2, fromCache: false, problems: 0 },
): SearchReply => ({
  hits,
  total: hits.length,
  collections: [{ name: 'ansible.builtin', count: 2 }],
  status,
  ai: { state: 'off' },
})

const detail: DetailReply = {
  status: 'ok',
  detail: {
    ...copy,
    description: ['Copies a file with `dest`.'],
    options: [
      {
        name: 'mode',
        type: 'raw',
        required: false,
        aliases: [],
        choices: [],
        description: ['Permissions.'],
        suboptions: [],
      },
      {
        name: 'dest',
        type: 'path',
        required: true,
        aliases: [],
        choices: [],
        description: ['Remote path.'],
        suboptions: [],
      },
    ],
    examples: '- name: Copy\n  ansible.builtin.copy:\n    src: a\n    dest: /tmp/a',
    returns: [],
    notes: [],
    authors: ['Ansible Core Team'],
  },
}

let statusSink: ((status: IndexStatus) => void) | undefined

beforeEach(() => {
  useModulesStore.setState({
    query: '',
    collection: '',
    type: '',
    reply: undefined,
    status: { state: 'idle' },
    selected: undefined,
    detail: undefined,
    error: undefined,
  })
  statusSink = undefined
  vi.spyOn(window.playwerk.modules, 'status').mockImplementation((_input, handlers) => {
    statusSink = handlers.onData
    return () => undefined
  })
  vi.spyOn(window.playwerk.modules, 'search').mockResolvedValue({ ok: true, value: reply() })
  vi.spyOn(window.playwerk.modules, 'detail').mockResolvedValue({ ok: true, value: detail })
})

describe('ModulesView', () => {
  it('lists the hits, and asks again when the user types or chooses a collection', async () => {
    const user = userEvent.setup()
    const search = vi.spyOn(window.playwerk.modules, 'search')
    render(<ModulesView />)
    expect(await screen.findByTestId('module-hit-ansible.builtin.copy')).toBeInTheDocument()
    expect(screen.getByTestId('modules-count')).toHaveTextContent('2 Treffer')

    await user.type(screen.getByTestId('modules-search'), 'cop')
    await waitFor(() => expect(search).toHaveBeenLastCalledWith({ query: 'cop', limit: 200 }))
    await user.selectOptions(screen.getByTestId('modules-collection'), 'ansible.builtin')
    await waitFor(() =>
      expect(search).toHaveBeenLastCalledWith({
        query: 'cop',
        collection: 'ansible.builtin',
        limit: 200,
      }),
    )
    await user.selectOptions(screen.getByTestId('modules-type'), 'lookup')
    await waitFor(() =>
      expect(search).toHaveBeenLastCalledWith({
        query: 'cop',
        collection: 'ansible.builtin',
        type: 'lookup',
        limit: 200,
      }),
    )
  })

  it('shows the progress of reading the index, and the search results that come meanwhile', async () => {
    render(<ModulesView />)
    await screen.findByTestId('module-hit-ansible.builtin.copy')
    statusSink?.({ state: 'building', phase: 'details', done: 40, total: 400 })
    expect(await screen.findByText(/Texte werden gelesen: 40 von 400/)).toBeInTheDocument()
    statusSink?.({ state: 'ready', count: 400, fromCache: true, problems: 2 })
    expect(
      await screen.findByText(
        /400 Einträge im Index \(aus dem Zwischenspeicher\)\. 2 ließen sich nicht lesen/,
      ),
    ).toBeInTheDocument()
  })

  it('shows the documentation of the chosen module: parameters with the required ones first, and the example', async () => {
    const user = userEvent.setup()
    render(<ModulesView />)
    await user.click(await screen.findByTestId('module-hit-ansible.builtin.copy'))
    const view = await screen.findByTestId('module-detail')
    expect(within(view).getByTestId('module-title')).toHaveTextContent('ansible.builtin.copy')
    const options = within(within(view).getByTestId('module-options')).getAllByTestId(/^option-/)
    expect(options.map((row) => row.dataset['testid'])).toEqual(['option-dest', 'option-mode'])
    expect(within(options[0]!).getByText('Pflicht')).toBeInTheDocument()
    expect(within(view).getByTestId('module-examples')).toHaveTextContent('ansible.builtin.copy:')
  })

  it('inserts the example task through the editor and moves to the editor; says why when it cannot', async () => {
    const user = userEvent.setup()
    const insert = vi.spyOn(useEditorStore.getState(), 'insertTask')
    useEditorStore.setState({ insertTask: insert })
    insert.mockResolvedValueOnce('no-file').mockResolvedValueOnce('inserted')
    useNavigationStore.setState({ section: 'modules' })
    render(<ModulesView />)
    await user.click(await screen.findByTestId('module-hit-ansible.builtin.copy'))
    await user.click(await screen.findByTestId('module-insert'))
    expect(await screen.findByTestId('module-insert-notice')).toHaveTextContent(
      'Öffne zuerst eine YAML-Datei',
    )
    expect(useNavigationStore.getState().section).toBe('modules')
    await user.click(screen.getByTestId('module-insert'))
    await waitFor(() => expect(useNavigationStore.getState().section).toBe('editor'))
    expect(insert).toHaveBeenLastCalledWith(
      expect.stringContaining('- name: Copy\n  ansible.builtin.copy:'),
    )
  })

  it('does not offer to insert a plugin that is no module as a task', async () => {
    const user = userEvent.setup()
    vi.spyOn(window.playwerk.modules, 'detail').mockResolvedValue({
      ok: true,
      value: {
        status: 'ok',
        detail: {
          ...(detail as { detail: object }).detail,
          name: 'ansible.builtin.file',
          type: 'lookup',
        } as never,
      },
    })
    vi.spyOn(window.playwerk.modules, 'search').mockResolvedValue({
      ok: true,
      value: reply([
        {
          name: 'ansible.builtin.file',
          type: 'lookup' as const,
          collection: 'ansible.builtin',
          shortDescription: 'read file contents',
        },
      ]),
    })
    render(<ModulesView />)
    await user.click(await screen.findByTestId('module-hit-ansible.builtin.file'))
    expect(await screen.findByTestId('module-insert')).toBeDisabled()
  })

  it('says so when ansible-doc is missing', async () => {
    vi.spyOn(window.playwerk.modules, 'search').mockResolvedValue({
      ok: true,
      value: {
        hits: [],
        total: 0,
        collections: [],
        status: { state: 'no-ansible' },
        ai: { state: 'off' },
      },
    })
    render(<ModulesView />)
    expect(await screen.findAllByText(/ansible-doc wurde nicht gefunden/)).not.toHaveLength(0)
  })

  it('says what the AI search is doing, marks the hits it brought in, and asks again when it becomes ready', async () => {
    const search = vi.spyOn(window.playwerk.modules, 'search').mockResolvedValue({
      ok: true,
      value: {
        ...reply([copy, apt]),
        ai: { state: 'indexing', done: 40, total: 100 },
      },
    })
    render(<ModulesView />)
    expect((await screen.findByTestId('modules-ai')).textContent).toContain('40 %')
    expect(screen.queryByTestId('module-ai-ansible.builtin.copy')).toBeNull()

    // The meaning is ready: the explorer asks again (there is a request) and marks the new hits.
    await userEvent.type(screen.getByTestId('modules-search'), 'Datei kopieren')
    search.mockResolvedValue({
      ok: true,
      value: { ...reply([copy]), ai: { state: 'ready' }, aiHits: ['module:ansible.builtin.copy'] },
    })
    useModulesStore.getState().onAi({ state: 'ready' })
    expect(await screen.findByTestId('module-ai-ansible.builtin.copy')).toBeTruthy()
    expect(screen.getByTestId('modules-ai').getAttribute('data-state')).toBe('ready')
  })

  it('shows nothing about the AI search when it is off', async () => {
    vi.spyOn(window.playwerk.modules, 'search').mockResolvedValue({ ok: true, value: reply() })
    render(<ModulesView />)
    await screen.findByTestId('module-hit-ansible.builtin.copy')
    expect(screen.queryByTestId('modules-ai')).toBeNull()
  })
})
