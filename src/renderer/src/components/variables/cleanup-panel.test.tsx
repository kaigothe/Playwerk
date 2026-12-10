import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CleanupReport } from '@shared/cleanup'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { CleanupPanel } from './cleanup-panel'

const report: CleanupReport = {
  incomplete: false,
  ignored: [],
  findings: [
    {
      id: '1',
      kind: 'unused-variable',
      certainty: 'sure',
      reason: 'no-use',
      path: 'group_vars/all.yml',
      line: 4,
      name: 'leftover',
    },
    {
      id: '2',
      kind: 'unused-variable',
      certainty: 'unsure',
      reason: 'role-interface',
      path: 'roles/web/defaults/main.yml',
      line: 1,
      name: 'web_port',
    },
    {
      id: '3',
      kind: 'redundant-definition',
      certainty: 'sure',
      reason: 'same-value',
      path: 'group_vars/web.yml',
      line: 2,
      name: 'port',
      detail: 'group_vars/all.yml:1',
    },
    {
      id: '4',
      kind: 'unused-role',
      certainty: 'sure',
      reason: 'no-reference',
      path: 'roles/lonely',
      name: 'lonely',
    },
  ],
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(window.playwerk.cleanup, 'report').mockResolvedValue({
    ok: true,
    value: report,
  } as never)
})

describe('the clean-up report', () => {
  it('groups the findings by kind, with how certain each is and why', async () => {
    render(<CleanupPanel />)
    const groups = await screen.findAllByTestId('cleanup-group')
    expect(groups.map((group) => group.getAttribute('data-kind'))).toEqual([
      'unused-variable',
      'redundant-definition',
      'unused-role',
    ])
    const rows = within(groups[0]!).getAllByTestId('cleanup-finding')
    expect(within(rows[0]!).getByTestId('cleanup-certainty')).toHaveTextContent('sicher')
    expect(within(rows[1]!).getByTestId('cleanup-certainty')).toHaveTextContent('nicht sicher')
    expect(within(rows[1]!).getByTestId('cleanup-reason')).toHaveTextContent('Vorgabe einer Role')
    expect(within(groups[1]!).getByTestId('cleanup-reason')).toHaveTextContent(
      'group_vars/all.yml:1',
    )
  })

  it('filters by kind and by certainty', async () => {
    const user = userEvent.setup()
    render(<CleanupPanel />)
    await screen.findAllByTestId('cleanup-group')
    await user.selectOptions(screen.getByTestId('cleanup-filter-certainty'), 'unsure')
    expect(screen.getAllByTestId('cleanup-finding')).toHaveLength(1)
    await user.selectOptions(screen.getByTestId('cleanup-filter-certainty'), '')
    await user.selectOptions(screen.getByTestId('cleanup-filter-kind'), 'unused-role')
    expect(screen.getAllByTestId('cleanup-finding')).toHaveLength(1)
    await user.selectOptions(screen.getByTestId('cleanup-filter-kind'), 'undefined-variable')
    expect(screen.getByTestId('cleanup-empty')).toBeInTheDocument()
  })

  it('opens the place in the editor; a role opens its tasks file', async () => {
    const user = userEvent.setup()
    render(<CleanupPanel />)
    const rows = await screen.findAllByTestId('cleanup-finding')
    await user.click(within(rows[3]!).getByTestId('cleanup-open'))
    expect(useNavigationStore.getState().section).toBe('editor')
  })

  it('says when the project was bigger than what is looked at', async () => {
    vi.spyOn(window.playwerk.cleanup, 'report').mockResolvedValue({
      ok: true,
      value: { findings: [], ignored: [], incomplete: true },
    } as never)
    render(<CleanupPanel />)
    expect(await screen.findByTestId('cleanup-incomplete')).toBeInTheDocument()
    expect(screen.getByTestId('cleanup-empty')).toBeInTheDocument()
  })

  it('offers to take out a certain variable, shows what changes first, and does it after the click', async () => {
    const user = userEvent.setup()
    vi.spyOn(window.playwerk.cleanup, 'preview').mockResolvedValue({
      ok: true,
      value: {
        ok: true,
        lines: [
          { no: 3, text: 'keep: 2', removed: false },
          { no: 4, text: 'leftover: 1', removed: true },
        ],
      },
    } as never)
    const remove = vi
      .spyOn(window.playwerk.cleanup, 'remove')
      .mockResolvedValue({ ok: true, value: { ok: true } } as never)
    render(<CleanupPanel />)
    const rows = await screen.findAllByTestId('cleanup-finding')
    // Only certain variable findings can be taken out: not the one with an unsure reason.
    expect(within(rows[1]!).queryByTestId('cleanup-remove')).toBeNull()
    await user.click(within(rows[0]!).getByTestId('cleanup-remove'))
    const preview = await screen.findByTestId('cleanup-remove-preview')
    expect(preview).toHaveTextContent('leftover: 1')
    expect(preview.querySelectorAll('[data-removed]')).toHaveLength(1)
    await user.click(screen.getByTestId('cleanup-remove-confirm'))
    expect(remove).toHaveBeenCalledWith({ path: 'group_vars/all.yml', name: 'leftover', line: 4 })
    await waitFor(() => expect(window.playwerk.cleanup.report).toHaveBeenCalledTimes(2))
  })

  it('says why a variable cannot be taken out by itself and does not offer the button then', async () => {
    const user = userEvent.setup()
    vi.spyOn(window.playwerk.cleanup, 'preview').mockResolvedValue({
      ok: true,
      value: { ok: false, reason: 'not-top-level' },
    } as never)
    render(<CleanupPanel />)
    const rows = await screen.findAllByTestId('cleanup-finding')
    await user.click(within(rows[0]!).getByTestId('cleanup-remove'))
    expect(await screen.findByTestId('cleanup-remove-problem')).toHaveTextContent('obersten Ebene')
    expect(screen.getByTestId('cleanup-remove-confirm')).toBeDisabled()
  })

  it('records an exception only with a reason, and lists and takes back the exceptions', async () => {
    const user = userEvent.setup()
    const ignore = vi
      .spyOn(window.playwerk.cleanup, 'ignore')
      .mockResolvedValue({ ok: true, value: undefined } as never)
    const unignore = vi
      .spyOn(window.playwerk.cleanup, 'unignore')
      .mockResolvedValue({ ok: true, value: undefined } as never)
    vi.spyOn(window.playwerk.cleanup, 'report').mockResolvedValue({
      ok: true,
      value: {
        ...report,
        ignored: [{ kind: 'unused-role', name: 'shared', reason: 'used elsewhere' }],
      },
    } as never)
    render(<CleanupPanel />)
    const rows = await screen.findAllByTestId('cleanup-finding')
    await user.click(within(rows[3]!).getByTestId('cleanup-ignore'))
    expect(screen.getByTestId('cleanup-ignore-confirm')).toBeDisabled()
    await user.type(screen.getByTestId('cleanup-ignore-reason'), 'Wird anderswo genutzt')
    await user.click(screen.getByTestId('cleanup-ignore-confirm'))
    expect(ignore).toHaveBeenCalledWith({
      kind: 'unused-role',
      name: 'lonely',
      reason: 'Wird anderswo genutzt',
    })
    const list = screen.getByTestId('cleanup-exceptions')
    expect(list).toHaveTextContent('shared')
    await user.click(within(list).getByTestId('cleanup-unignore'))
    expect(unignore).toHaveBeenCalledWith({ kind: 'unused-role', name: 'shared' })
  })
})
