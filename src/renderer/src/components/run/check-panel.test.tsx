import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CheckResult, Finding } from '@shared/check'
import { useCheckStore } from '@renderer/stores/check-store'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { RunView } from '@renderer/views/run-view'

const lintFinding: Finding = {
  source: 'lint',
  rule: 'fqcn[action-core]',
  severity: 'error',
  message: 'Use FQCN for builtin module actions (copy).',
  path: 'playbooks/a.yml',
  line: 5,
  column: 7,
  docUrl: 'https://docs.ansible.com/projects/lint/rules/fqcn/',
}
const warning: Finding = {
  ...lintFinding,
  rule: 'yaml[x]',
  severity: 'warning',
  message: 'Spaces',
  line: 9,
  docUrl: undefined as never,
}

function setup(lint: CheckResult = { status: 'ok', findings: [lintFinding, warning] }) {
  vi.spyOn(window.playwerk.workspace, 'list').mockImplementation(({ dir }) =>
    Promise.resolve({
      ok: true,
      value: {
        dir,
        truncated: false,
        entries:
          dir === 'playbooks'
            ? [
                {
                  path: 'playbooks/site.yml',
                  name: 'site.yml',
                  isDirectory: false,
                  isSymlink: false,
                  kind: 'playbook' as const,
                },
              ]
            : [
                {
                  path: 'README.md',
                  name: 'README.md',
                  isDirectory: false,
                  isSymlink: false,
                  kind: 'file' as const,
                },
              ],
      },
    }),
  )
  return {
    lintCall: vi.spyOn(window.playwerk.check, 'lint').mockResolvedValue({ ok: true, value: lint }),
    syntaxCall: vi
      .spyOn(window.playwerk.check, 'syntax')
      .mockResolvedValue({ ok: true, value: { status: 'ok', findings: [] } }),
  }
}

async function renderChecks() {
  render(<RunView />)
  await userEvent.click(screen.getByTestId('run-tab-check'))
}

beforeEach(() => {
  useCheckStore.getState().reset()
  useProjectStore.setState({ project: { path: '/p', name: 'p' } as never })
})

describe('CheckPanel', () => {
  it('lists what lint found, worst first with a count, and opens a finding in the editor at its line', async () => {
    const { lintCall } = setup()
    const openFile = vi.spyOn(useEditorStore.getState(), 'openFile').mockResolvedValue()
    await renderChecks()
    await userEvent.click(screen.getByTestId('lint-run'))
    expect(lintCall).toHaveBeenCalledOnce()
    expect((await screen.findByTestId('lint-summary')).textContent).toBe('1 Fehler · 1 Warnungen')
    const rows = screen.getAllByTestId('finding')
    expect(rows.map((row) => row.getAttribute('data-severity'))).toEqual(['error', 'warning'])

    await userEvent.click(within(rows[0]!).getByTestId('finding-open'))
    expect(useNavigationStore.getState().section).toBe('editor')
    expect(openFile).toHaveBeenCalledWith('playbooks/a.yml', { line: 5, column: 7 })
  })

  it('links the rule to its documentation, in the system browser', async () => {
    setup()
    const open = vi
      .spyOn(window.playwerk.shell, 'openExternal')
      .mockResolvedValue({ ok: true, value: undefined })
    await renderChecks()
    await userEvent.click(screen.getByTestId('lint-run'))
    await userEvent.click(await screen.findByTestId('finding-doc'))
    expect(open).toHaveBeenCalledWith({ url: 'https://docs.ansible.com/projects/lint/rules/fqcn/' })
    expect(screen.getAllByTestId('finding-doc')).toHaveLength(1) // the second finding has no link
  })

  it('checks the syntax of the chosen playbook, from the playbooks the project has', async () => {
    const { syntaxCall } = setup()
    await renderChecks()
    await vi.waitFor(() =>
      expect(screen.getByTestId('syntax-playbook').textContent).toContain('playbooks/site.yml'),
    )
    await userEvent.click(screen.getByTestId('syntax-run'))
    expect(syntaxCall).toHaveBeenCalledWith({ playbook: 'playbooks/site.yml' })
    expect(await screen.findByTestId('syntax-clean')).toBeTruthy()
  })

  it('says a clean project is clean', async () => {
    setup({ status: 'ok', findings: [] })
    await renderChecks()
    await userEvent.click(screen.getByTestId('lint-run'))
    expect(await screen.findByTestId('lint-clean')).toBeTruthy()
  })

  it('points to the installation when ansible-lint is missing', async () => {
    setup({ status: 'missing-tool', tool: 'ansible-lint' })
    await renderChecks()
    await userEvent.click(screen.getByTestId('lint-run'))
    expect((await screen.findByTestId('lint-missing')).textContent).toMatch(
      /ansible-lint ist nicht installiert/,
    )
  })

  it('offers the vault when the syntax check needs it, and shows other failures', async () => {
    const { syntaxCall, lintCall } = setup({ status: 'failed', message: 'boom' })
    syntaxCall.mockResolvedValue({ ok: true, value: { status: 'vault-locked' } })
    await renderChecks()
    await vi.waitFor(() =>
      expect(screen.getByTestId('syntax-playbook').textContent).toContain('site.yml'),
    )
    await userEvent.click(screen.getByTestId('syntax-run'))
    expect(await screen.findByTestId('syntax-vault')).toBeTruthy()
    await userEvent.click(screen.getByTestId('lint-run'))
    expect((await screen.findByTestId('lint-problem')).textContent).toBe('boom')
    expect(lintCall).toHaveBeenCalledOnce()
  })

  it('keeps the results when the user leaves the area and comes back', async () => {
    setup()
    const first = render(<RunView />)
    await userEvent.click(screen.getByTestId('run-tab-check'))
    await userEvent.click(screen.getByTestId('lint-run'))
    await screen.findByTestId('lint-summary')
    first.unmount()
    render(<RunView />)
    await userEvent.click(screen.getByTestId('run-tab-check'))
    expect(screen.getByTestId('lint-summary')).toBeTruthy()
  })
})
