/*
 * Paths between Windows and a WSL2 distribution. Ansible runs inside the distribution, the
 * project lives on the Windows side (`C:\Users\kai\projekt`) or inside the distribution
 * (`\\wsl.localhost\Ubuntu\home\kai\projekt`); the tools need the Linux form.
 *
 * Translated here, as text, because it must be quick and testable on every system. `wslpath`
 * would also know a custom mount root (`/etc/wsl.conf`, `root = /`); the controller asks it for
 * the cases that are not recognised here.
 */

export class WslPathError extends Error {}

const DRIVE = /^([A-Za-z]):[\\/](.*)$/
const DRIVE_ROOT = /^([A-Za-z]):$/
const UNC = /^\\\\(?:wsl\$|wsl\.localhost)\\([^\\/]+)(?:[\\/](.*))?$/i

function normalise(rest: string): string {
  return rest
    .split(/[\\/]+/)
    .filter((part) => part !== '' && part !== '.')
    .join('/')
}

/**
 * `C:\Users\kai` → `/mnt/c/Users/kai`; `\\wsl.localhost\Ubuntu\home\kai` → `/home/kai`, but only
 * for the distribution that is asked (a path in another distribution is not reachable from it).
 * Paths that are already Linux paths pass through. Anything else is refused.
 */
export function windowsToWsl(path: string, distro: string, mountRoot = '/mnt'): string {
  const root = mountRoot.replace(/\/+$/, '')
  if (path.startsWith('/')) return path

  const unc = UNC.exec(path)
  if (unc) {
    if (unc[1]!.toLowerCase() !== distro.toLowerCase()) {
      throw new WslPathError(`The path is in the distribution "${unc[1]}", not in "${distro}".`)
    }
    return `/${normalise(unc[2] ?? '')}`
  }

  const drive = DRIVE.exec(path) ?? (DRIVE_ROOT.test(path) ? [path, path[0]!, ''] : null)
  if (drive) {
    const rest = normalise(drive[2] ?? '')
    return `${root}/${drive[1]!.toLowerCase()}${rest ? `/${rest}` : ''}`
  }
  throw new WslPathError(`"${path}" is not a Windows path that WSL can reach.`)
}

/** `/mnt/c/Users/kai` → `C:\Users\kai`; `/home/kai` → `\\wsl.localhost\Ubuntu\home\kai`. */
export function wslToWindows(path: string, distro: string, mountRoot = '/mnt'): string {
  if (!path.startsWith('/')) throw new WslPathError(`"${path}" is not a Linux path.`)
  const mount = new RegExp(
    `^${mountRoot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/([A-Za-z])(?:/(.*))?$`,
  ).exec(path)
  if (mount) {
    const rest = normalise(mount[2] ?? '').replaceAll('/', '\\')
    return `${mount[1]!.toUpperCase()}:\\${rest}`
  }
  const rest = normalise(path).replaceAll('/', '\\')
  return `\\\\wsl.localhost\\${distro}${rest ? `\\${rest}` : ''}`
}

/** True for a path on the Windows file system (reached through `/mnt/c`): slow for Ansible, see DECISIONS.md. */
export function isOnWindowsDrive(wslPath: string, mountRoot = '/mnt'): boolean {
  return new RegExp(`^${mountRoot}/[a-z](/|$)`).test(wslPath)
}
