import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { ConnectionTestEvent, HostTestResult } from '../../src/shared/inventory'
import { LocalController } from '../../src/main/bridge/local-controller'
import { isTestablePattern, testConnection } from '../../src/main/inventory/connection-test'
import { InventoryInputError } from '../../src/main/inventory/service'
import { hasCommand, isCI, repoRoot } from './helpers'

const available = (await hasCommand('ansible')) && (await hasCommand('ansible-inventory'))
const env = process.env as Record<string, string>
const controller = new LocalController(env)

describe.skipIf(!available && !isCI)('connection test with ansible', () => {
  let root: string

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'playwerk-conn-'))
    await writeFile(
      join(root, 'hosts.yml'),
      `all:
  children:
    local:
      hosts:
        here:
          ansible_connection: local
          ansible_python_interpreter: "{{ ansible_playbook_python }}"
    broken:
      hosts:
        refused:
          ansible_host: 127.0.0.1
          ansible_port: 1
          ansible_connection: ssh
        nopython:
          ansible_connection: local
          ansible_python_interpreter: /nonexistent/python
        nodns:
          ansible_host: does-not-exist.invalid
          ansible_connection: ssh
`,
    )
  })

  const deps = () => ({
    getRoot: () => Promise.resolve(root),
    controller: () => Promise.resolve(controller),
    locateTool: (tool: string) => controller.which(tool),
    toolEnv: () => Promise.resolve(env),
    vault: { session: () => Promise.resolve(undefined) },
    callbackPluginsDir: join(repoRoot, 'resources/ansible/callback_plugins'),
  })

  async function run(pattern: string) {
    const events: ConnectionTestEvent[] = []
    await testConnection(deps(), 'hosts.yml', pattern, (event) => events.push(event))
    const results = new Map<string, HostTestResult>()
    for (const event of events)
      if (event.type === 'result') results.set(event.result.host, event.result)
    return { events, results }
  }

  it('says a reachable host is reachable', async () => {
    const { results, events } = await run('here')
    expect(results.get('here')).toEqual({ host: 'here', outcome: 'reachable' })
    expect(events.at(-1)).toEqual({ type: 'done', matched: true })
  })

  it('tells apart a refused connection, a missing Python and a name that does not exist', async () => {
    const { results } = await run('broken')
    expect(results.get('refused')).toMatchObject({ outcome: 'failed', reason: 'refused' })
    expect(results.get('nopython')).toMatchObject({ outcome: 'failed', reason: 'no-python' })
    expect(results.get('nodns')).toMatchObject({ outcome: 'failed', reason: 'dns' })
    // The original message is kept for the details.
    const refused = results.get('refused')
    expect(refused?.outcome === 'failed' && refused.message).toMatch(/Connection refused/)
  }, 120_000)

  it('tests all hosts at once and reports each one', async () => {
    const { results } = await run('all')
    expect([...results.keys()].sort()).toEqual(['here', 'nodns', 'nopython', 'refused'])
    expect(results.get('here')?.outcome).toBe('reachable')
  }, 120_000)

  it('says when the name matches no host', async () => {
    const { events } = await run('nothing_here')
    expect(events.at(-1)).toEqual({ type: 'done', matched: false })
  })

  it('stops when aborted', async () => {
    const abort = new AbortController()
    abort.abort()
    const events: ConnectionTestEvent[] = []
    await testConnection(deps(), 'hosts.yml', 'all', (event) => events.push(event), abort.signal)
    expect(events.filter((event) => event.type === 'done')).toEqual([])
  })

  it('does not take anything for a host or group name that Ansible could read as an option or expression', async () => {
    for (const bad of ['-m', '--list-hosts', 'a:b', 'a,b', '!x', '&x', 'a b', '$(id)', '*']) {
      expect(isTestablePattern(bad)).toBe(false)
      await expect(
        testConnection(deps(), 'hosts.yml', bad, () => undefined),
      ).rejects.toBeInstanceOf(InventoryInputError)
    }
    for (const good of ['all', 'dev-web-01', 'webservers', '10.0.0.1']) {
      expect(isTestablePattern(good)).toBe(true)
    }
  })
})
