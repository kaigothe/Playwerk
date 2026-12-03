/*
 * What `wsl.exe` prints about itself. Its own messages (not those of the commands run inside a
 * distribution) are UTF-16, little endian, with a byte order mark and NUL bytes between letters
 * when read as text; the list of distributions comes in that form.
 */

/** Decodes the output of `wsl.exe` itself. */
export function decodeWslOutput(data: Buffer): string {
  // UTF-16LE has a zero as the second byte of every ASCII letter; plain UTF-8 has none.
  const looksUtf16 =
    data.length >= 2 && ((data[0] === 0xff && data[1] === 0xfe) || data.subarray(0, 40).includes(0))
  const text = looksUtf16 ? data.toString('utf16le') : data.toString('utf8')
  return text.replace(/^\uFEFF/, '').replaceAll('\r', '')
}

/** The names printed by `wsl.exe -l -q`, one per line. A name may contain spaces. */
export function parseDistroList(output: string): string[] {
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

export interface WslDistro {
  name: string
  state: 'Running' | 'Stopped' | string
  /** 1 or 2. Ansible should run in a WSL2 distribution: WSL1 has no real Linux kernel. */
  version: number
  isDefault: boolean
}

/** The table of `wsl.exe -l -v`:  `* Ubuntu   Running   2`. */
export function parseDistroTable(output: string): WslDistro[] {
  const distros: WslDistro[] = []
  for (const raw of output.split('\n')) {
    const line = raw.trimEnd()
    const match = /^(\*?)\s*(.+?)\s{2,}(\S+)\s+(\d)$/.exec(line.trim().length === 0 ? '' : line)
    if (!match || match[2] === 'NAME') continue
    distros.push({
      name: match[2]!,
      state: match[3]!,
      version: Number(match[4]),
      isDefault: match[1] === '*',
    })
  }
  return distros
}

/** Distributions that Docker Desktop creates for itself: not for running Ansible. */
export function isUsableDistro(name: string): boolean {
  return !/^docker-desktop(-data)?$/i.test(name)
}
