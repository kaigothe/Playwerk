import { describe, expect, it } from 'vitest'
import { execFileAsync, fixtureProject, fixtureVaultPassFile, hasCommand, isCI } from './helpers'

const ansibleAvailable = await hasCommand('ansible-inventory')

async function hostVars(host: string, inventory = 'inventory/hosts.yml') {
  const { stdout } = await execFileAsync(
    'ansible-inventory',
    ['-i', inventory, '--vault-password-file', fixtureVaultPassFile, '--host', host],
    { cwd: fixtureProject },
  )
  return JSON.parse(stdout) as Record<string, unknown>
}

/** Guards the fixture project: the expected values are documented in its README. */
describe.skipIf(!ansibleAvailable && !isCI)('fixture project projekt-basis', () => {
  it.each([
    ['dev-web-01', 8000, 'dev'],
    ['dev-db-01', 8080, 'dev'],
    ['stage-web-01', 8000, 'staging'],
    ['prod-web-01', 443, 'prod'],
    ['prod-db-01', 80, 'prod'],
  ])('%s resolves http_port=%i and app_env=%s', async (host, httpPort, appEnv) => {
    const vars = await hostVars(host)
    expect(vars['http_port']).toBe(httpPort)
    expect(vars['app_env']).toBe(appEnv)
  })

  it('resolves the same values from the INI inventory', async () => {
    const vars = await hostVars('dev-web-01', 'inventory/hosts.ini')
    expect(vars['http_port']).toBe(8000)
  })

  it('decrypts the vault file with the test password', async () => {
    const vars = await hostVars('prod-db-01')
    expect(vars['vault_api_token']).toBe('test-api-token')
  })

  it('passes the syntax check', async () => {
    await expect(
      execFileAsync(
        'ansible-playbook',
        ['--syntax-check', 'playbooks/site.yml', 'playbooks/ping.yml'],
        { cwd: fixtureProject },
      ),
    ).resolves.toBeDefined()
  })
})
