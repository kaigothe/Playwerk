import { describe, expect, it } from 'vitest'
import { detectWsl, type WslProbe } from './wsl-detect'

const utf16 = (text: string) =>
  Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])

const table = (rows: string[]) => utf16(`  NAME   STATE   VERSION\r\n${rows.join('\r\n')}\r\n`)

const probe = (
  output: Buffer | undefined,
  versions: Record<string, string | undefined>,
): WslProbe => ({
  runWsl: () => Promise.resolve(output),
  ansibleVersion: (distro) => Promise.resolve(versions[distro]),
})

describe('detectWsl', () => {
  it('says WSL is unavailable when wsl.exe cannot be run', async () => {
    expect(await detectWsl(probe(undefined, {}))).toEqual({ status: 'unavailable' })
  })

  it('has no usable distribution when there are only WSL1 ones or Docker Desktop’s', async () => {
    const report = await detectWsl(
      probe(table(['* Debian   Running   1', '  docker-desktop   Running   2']), {}),
    )
    expect(report.status).toBe('no-distro')
  })

  it('chooses the default distribution when it has Ansible', async () => {
    const report = await detectWsl(
      probe(table(['  Debian   Stopped   2', '* Ubuntu   Running   2']), {
        Debian: '2.16.1',
        Ubuntu: '2.17.2',
      }),
    )
    expect(report).toMatchObject({
      status: 'ok',
      chosen: { name: 'Ubuntu', ansible: '2.17.2', isDefault: true },
    })
  })

  it('takes the first one with Ansible when the default has none, and none when no one has', async () => {
    const some = await detectWsl(
      probe(table(['* Ubuntu   Running   2', '  Debian   Stopped   2']), { Debian: '2.16.1' }),
    )
    expect(some).toMatchObject({ status: 'ok', chosen: { name: 'Debian' } })
    const none = await detectWsl(probe(table(['* Ubuntu   Running   2']), {}))
    expect(none).toMatchObject({ status: 'ok', chosen: undefined })
    expect(none.status === 'ok' && none.candidates).toHaveLength(1)
  })
})
