import { decodeWslOutput, isUsableDistro, parseDistroTable, type WslDistro } from './wsl-list'
import { WslController } from './wsl-controller'

export interface WslCandidate extends WslDistro {
  /** The version Ansible reports in this distribution, or undefined when it has none. */
  ansible: string | undefined
}

export type WslReport =
  /** Not Windows, or `wsl.exe` is not there: WSL is not installed. */
  | { status: 'unavailable' }
  /** WSL is there but no distribution suitable for running Ansible. */
  | { status: 'no-distro'; distros: WslDistro[] }
  | { status: 'ok'; candidates: WslCandidate[]; chosen: WslCandidate | undefined }

export interface WslProbe {
  /** Output of `wsl.exe` itself, as bytes (it is UTF-16). Undefined: it could not be run. */
  runWsl: (args: string[]) => Promise<Buffer | undefined>
  /** Ansible's version in a distribution (`ansible --version` there), or undefined. */
  ansibleVersion: (distro: string) => Promise<string | undefined>
}

/**
 * Looks for WSL2 distributions Ansible could run in. WSL1 is left out (it has no real Linux
 * kernel and is slow with many small files), and so are the ones Docker Desktop creates. The
 * default distribution with Ansible is chosen; else the first one with Ansible.
 */
export async function detectWsl(probe: WslProbe): Promise<WslReport> {
  const output = await probe.runWsl(['-l', '-v'])
  if (output === undefined) return { status: 'unavailable' }
  const distros = parseDistroTable(decodeWslOutput(output))
  const usable = distros.filter((distro) => distro.version === 2 && isUsableDistro(distro.name))
  if (usable.length === 0) return { status: 'no-distro', distros }

  const candidates: WslCandidate[] = []
  for (const distro of usable) {
    candidates.push({ ...distro, ansible: await probe.ansibleVersion(distro.name) })
  }
  const withAnsible = candidates.filter((candidate) => candidate.ansible !== undefined)
  const chosen = withAnsible.find((candidate) => candidate.isDefault) ?? withAnsible[0]
  return { status: 'ok', candidates, chosen }
}

/** The real probe: `wsl.exe` on Windows, and `ansible --version` inside each distribution. */
export function systemWslProbe(
  spawnBytes: (cmd: string, args: string[]) => Promise<Buffer | undefined>,
): WslProbe {
  return {
    runWsl: (args) => spawnBytes('wsl.exe', args),
    async ansibleVersion(distro) {
      const result = await new WslController(distro)
        .run('ansible', ['--version'], { timeoutMs: 30_000 })
        .catch(() => undefined)
      return result?.exitCode === 0 ? /\[core (\d[\w.]*)\]/.exec(result.stdout)?.[1] : undefined
    },
  }
}
