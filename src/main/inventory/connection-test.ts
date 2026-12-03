import { join } from 'node:path'
import type { ConnectionTestEvent, HostTestResult } from '@shared/inventory'
import { runAnsibleWithVault } from '../vault/run'
import type { VaultService } from '../vault/service'
import type { Controller } from '../bridge/controller'
import { classifyFailure, tidyMessage } from './classify'
import { HOST_NAME, GROUP_NAME } from './edit'
import { InventoryInputError } from './service'
import { insideProject } from './sources'

export interface ConnectionTestDeps {
  getRoot: () => Promise<string | undefined>
  controller: () => Promise<Controller>
  locateTool: (tool: string) => Promise<string | undefined>
  toolEnv: () => Promise<Record<string, string>>
  vault: Pick<VaultService, 'session'>
  /** Folder of the playwerk.py callback plugin on this computer. */
  callbackPluginsDir: string
}

/** What may be tested: all hosts, one group or one host. Never anything Ansible could take for an option or a pattern expression. */
export function isTestablePattern(pattern: string): boolean {
  return pattern === 'all' || HOST_NAME.test(pattern) || GROUP_NAME.test(pattern)
}

/**
 * Asks Ansible's `ping` module whether the hosts can be reached and logged in to, and reports
 * each host as soon as Ansible has its answer. Ends early when `signal` aborts.
 */
export async function testConnection(
  deps: ConnectionTestDeps,
  source: string,
  pattern: string,
  emit: (event: ConnectionTestEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const root = await deps.getRoot()
  if (!root) throw new InventoryInputError('No project is open.')
  const rel = insideProject(root, source)
  if (rel === undefined) throw new InventoryInputError('The inventory must be inside the project.')
  if (!isTestablePattern(pattern))
    throw new InventoryInputError('That is not a host or group name.')

  const tool = await deps.locateTool('ansible')
  if (!tool) {
    emit({ type: 'error', message: 'ansible-not-found' })
    return
  }

  const controller = await deps.controller()
  let matched = false
  let stderr = ''
  const seen = new Set<string>()
  const report = (result: HostTestResult) => {
    // An ad-hoc run has one task, so one result per host; a repeated one is ignored.
    if (seen.has(result.host)) return
    seen.add(result.host)
    matched = true
    emit({ type: 'result', result })
  }

  const result = await runAnsibleWithVault(
    deps.vault,
    controller,
    {
      tool: 'ansible',
      executable: tool,
      args: ['-i', rel, pattern, '-m', 'ansible.builtin.ping', '-f', '10'],
      cwd: root,
      callbackPluginsDir: await controller.toControllerPath(join(deps.callbackPluginsDir)),
      timeoutMs: 5 * 60_000,
      ...(signal && { signal }),
      onEvent: (event) => {
        if (event.type !== 'host-result') return
        if (event.status === 'ok' || event.status === 'changed') {
          report({ host: event.host, outcome: 'reachable' })
          return
        }
        const raw = event.msg ?? JSON.stringify(event.result)
        const text = `${raw}\n${String(event.result['module_stderr'] ?? '')}`
        report({
          host: event.host,
          outcome: 'failed',
          reason: classifyFailure(event.status, text),
          message: tidyMessage(raw),
        })
      },
      onRawLine: (line, stream) => {
        if (stream === 'stderr' && stderr.length < 4000) stderr += `${line}\n`
      },
    },
    await deps.toolEnv(),
  )

  if (result.aborted) return
  if (!matched && /\[ERROR\]|ERROR!/.test(stderr)) {
    // Ansible could not even start (an inventory it cannot read, a missing file).
    const line = stderr.split('\n').find((entry) => /ERROR/.test(entry)) ?? stderr
    emit({ type: 'error', message: tidyMessage(line.replace(/^\[ERROR\]:?\s*|^ERROR!\s*/, '')) })
    return
  }
  emit({ type: 'done', matched })
}
