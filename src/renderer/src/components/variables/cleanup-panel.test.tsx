import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CleanupReport } from '@shared/cleanup'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { CleanupPanel } from './cleanup-panel'

const report: CleanupReport = {
  incomplete: false,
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
      value: { findings: [], incomplete: true },
    } as never)
    render(<CleanupPanel />)
    expect(await screen.findByTestId('cleanup-incomplete')).toBeInTheDocument()
    expect(screen.getByTestId('cleanup-empty')).toBeInTheDocument()
  })
})
