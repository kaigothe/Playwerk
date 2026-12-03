import { createEventParser, type AnsibleEvent } from '@shared/bridge/events'
import type { Controller, RunResult } from './controller'
import { createLineSplitter } from './lines'

export interface AnsibleRunOptions {
  /** `ansible-playbook` for playbooks, `ansible` for ad-hoc commands. */
  tool: 'ansible-playbook' | 'ansible'
  args: readonly string[]
  /** The project folder: Ansible finds the project's ansible.cfg from here. */
  cwd: string
  /** Folder of the playwerk.py callback plugin, in the controller's path notation. */
  callbackPluginsDir: string
  /** Executable of `tool`. Defaults to the name, looked up on PATH. */
  executable?: string
  /** Extra environment variables for this run (e.g. ANSIBLE_VAULT_PASSWORD_FILE). */
  env?: Readonly<Record<string, string>>
  timeoutMs?: number
  signal?: AbortSignal
  onEvent: (event: AnsibleEvent) => void
  /** Output that is not an event: warnings, tracebacks. One call per line. */
  onRawLine?: (line: string, stream: 'stdout' | 'stderr') => void
}

/** Environment variables that make Ansible report through the Playwerk callback plugin. */
export function ansibleEnv(callbackPluginsDir: string): Record<string, string> {
  return {
    ANSIBLE_CALLBACK_PLUGINS: callbackPluginsDir,
    ANSIBLE_STDOUT_CALLBACK: 'playwerk',
    // Ad-hoc commands (`ansible`) load stdout callbacks other than `minimal` only with this.
    ANSIBLE_LOAD_CALLBACK_PLUGINS: '1',
    ANSIBLE_FORCE_COLOR: '0',
    ANSIBLE_NOCOLOR: '1',
    PYTHONUNBUFFERED: '1',
    PYTHONIOENCODING: 'utf-8',
  }
}

/**
 * Starts ansible-playbook or ansible and reports what happens as events. Resolves with the
 * process result when the run has ended (the exit code is Ansible's: 0 ok, 2 task failed,
 * 4 host unreachable, ...). Rejects only when the process could not be started.
 */
export async function runAnsible(
  controller: Controller,
  options: AnsibleRunOptions,
  baseEnv: Readonly<Record<string, string>> = process.env as Record<string, string>,
): Promise<RunResult> {
  const parser = createEventParser((parsed) => {
    if (parsed.kind === 'event') options.onEvent(parsed.event)
    else options.onRawLine?.(parsed.line, 'stdout')
  })

  const stderrLines = createLineSplitter((line) => options.onRawLine?.(line, 'stderr'))

  try {
    return await controller.run(options.executable ?? options.tool, options.args, {
      cwd: options.cwd,
      env: { ...baseEnv, ...ansibleEnv(options.callbackPluginsDir), ...options.env },
      ...(options.timeoutMs !== undefined && { timeoutMs: options.timeoutMs }),
      ...(options.signal && { signal: options.signal }),
      capture: false,
      onStdout: (chunk) => parser.push(chunk),
      onStderr: (chunk) => stderrLines.push(chunk),
    })
  } finally {
    parser.end()
    stderrLines.end()
  }
}
