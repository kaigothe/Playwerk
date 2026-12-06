import { realpath } from 'node:fs/promises'
import type { CheckResult, Finding } from '@shared/check'
import type { Controller } from '../bridge/controller'
import { insideProject } from '../inventory/sources'
import { runAnsibleWithVaultArgs } from '../inventory/run'
import { readProjectText, withoutDocLines } from './doc-lines'
import { parseLintJson, parseSyntaxOutput } from './parse'

export class CheckInputError extends Error {}

export interface CheckDeps {
  getRoot: () => Promise<string | undefined>
  /** The inventory the syntax check should use (the project's preferred one), if any. */
  inventory: () => Promise<string | undefined>
  controller: () => Promise<Controller>
  locateTool: (tool: string) => Promise<string | undefined>
  toolEnv: () => Promise<Record<string, string>>
  vaultSession: () => Promise<
    { args: string[]; env: Record<string, string>; close: () => Promise<void> } | undefined
  >
}

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 } as const

/** Worst first, then by file and line, so the list reads the same every time. */
export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      a.path.localeCompare(b.path) ||
      a.line - b.line,
  )
}

export class CheckService {
  constructor(private readonly deps: CheckDeps) {}

  private async root(): Promise<string> {
    const root = await this.deps.getRoot()
    if (!root) throw new CheckInputError('No project is open.')
    return root
  }

  private async roots(root: string): Promise<string[]> {
    // The project may be reached through a link (macOS: /var → /private/var).
    const real = await realpath(root).catch(() => root)
    return real === root ? [root] : [root, real]
  }

  /** ansible-lint for the project, a folder or a file (`target` relative to the project). */
  async lint(target?: string): Promise<CheckResult> {
    const root = await this.root()
    let rel: string | undefined
    if (target !== undefined && target !== '' && target !== '.') {
      rel = insideProject(root, target)
      if (rel === undefined) throw new CheckInputError('The target must be inside the project.')
    }
    const tool = await this.deps.locateTool('ansible-lint')
    if (!tool) return { status: 'missing-tool', tool: 'ansible-lint' }

    const controller = await this.deps.controller()
    const result = await runAnsibleWithVaultArgs(this.deps.vaultSession, async (extra) =>
      controller.run(tool, ['-f', 'json', '-q', '--nocolor', ...(rel ? ['--', rel] : [])], {
        cwd: root,
        env: { ...(await this.deps.toolEnv()), ...extra.env, NO_COLOR: '1' },
        timeoutMs: 5 * 60_000,
        maxCapturedBytes: 20 * 1024 * 1024,
      }),
    )
    const findings = parseLintJson(result.stdout, await this.roots(root))
    if (findings) {
      // ansible-lint does not know the `#|` documentation lines; what it says about them is dropped.
      const kept = await withoutDocLines(findings, (path) => readProjectText(root, path))
      return { status: 'ok', findings: sortFindings(kept) }
    }
    // Exit 0 with no output is a clean project; anything else is a tool that did not work.
    if (result.exitCode === 0 && result.stdout.trim() === '') return { status: 'ok', findings: [] }
    const message = (result.stderr || result.stdout).trim().split('\n').slice(-3).join('\n')
    return { status: 'failed', message: message.slice(0, 500) || 'ansible-lint failed.' }
  }

  /** `ansible-playbook --syntax-check` for one playbook. */
  async syntax(playbook: string): Promise<CheckResult> {
    const root = await this.root()
    const rel = insideProject(root, playbook)
    if (rel === undefined) throw new CheckInputError('The playbook must be inside the project.')
    const tool = await this.deps.locateTool('ansible-playbook')
    if (!tool) return { status: 'missing-tool', tool: 'ansible-playbook' }

    const inventory = await this.deps.inventory()
    const controller = await this.deps.controller()
    const result = await runAnsibleWithVaultArgs(this.deps.vaultSession, async (extra) =>
      controller.run(
        tool,
        ['--syntax-check', ...(inventory ? ['-i', inventory] : []), ...extra.args, '--', rel],
        {
          cwd: root,
          env: { ...(await this.deps.toolEnv()), ...extra.env, ANSIBLE_NOCOLOR: '1' },
          timeoutMs: 2 * 60_000,
        },
      ),
    )
    const output = `${result.stderr}\n${result.stdout}`
    if (/no vault secrets found|Decryption failed|vault password/i.test(output)) {
      return { status: 'vault-locked' }
    }
    if (result.exitCode === 0) return { status: 'ok', findings: [] }
    const findings = parseSyntaxOutput(output, await this.roots(root), rel)
    if (findings.length > 0) return { status: 'ok', findings }
    return {
      status: 'failed',
      message: output.trim().split('\n').slice(-3).join('\n').slice(0, 500),
    }
  }
}
