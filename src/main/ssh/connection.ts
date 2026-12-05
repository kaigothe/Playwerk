/*
 * The connection data of a host, merged the way the user expects: what the inventory says beats
 * `~/.ssh/config`, which beats the defaults. ssh2 reads neither, so Playwerk does.
 */

export interface SshConfigValues {
  hostName?: string
  user?: string
  port?: number
  identityFiles: string[]
  proxyJump?: string
}

interface Block {
  patterns: string[]
  options: [string, string][]
}

/** Parses the blocks of an ssh_config; `Match` blocks are skipped (not supported). */
function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [{ patterns: ['*'], options: [] }]
  let skipping = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const match = /^(\S+?)(?:\s*=\s*|\s+)(.+)$/.exec(line)
    if (!match) continue
    const key = match[1]!.toLowerCase()
    const value = match[2]!.trim().replace(/^"(.*)"$/, '$1')
    if (key === 'host') {
      skipping = false
      blocks.push({ patterns: value.split(/\s+/), options: [] })
    } else if (key === 'match') {
      skipping = true
    } else if (!skipping) {
      blocks[blocks.length - 1]!.options.push([key, value])
    }
  }
  return blocks
}

const glob = (pattern: string) =>
  new RegExp(
    `^${pattern
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.')}$`,
    'i',
  )

function applies(patterns: string[], host: string): boolean {
  let hit = false
  for (const pattern of patterns) {
    if (pattern.startsWith('!')) {
      if (glob(pattern.slice(1)).test(host)) return false
    } else if (glob(pattern).test(host)) hit = true
  }
  return hit
}

/** What ssh_config gives for `host`: for each option the first value found wins, as in OpenSSH. */
export function sshConfigFor(text: string, host: string): SshConfigValues {
  const result: SshConfigValues = { identityFiles: [] }
  for (const block of parseBlocks(text)) {
    if (!applies(block.patterns, host)) continue
    for (const [key, value] of block.options) {
      if (key === 'hostname') result.hostName ??= value.replace(/%h/g, host)
      else if (key === 'user') result.user ??= value
      else if (key === 'port') {
        const port = Number(value)
        if (Number.isInteger(port) && port > 0 && port < 65536) result.port ??= port
      } else if (key === 'identityfile') result.identityFiles.push(value)
      else if (key === 'proxyjump') result.proxyJump ??= value
    }
  }
  return result
}

/** A jump host as `[user@]host[:port]`. */
export interface JumpHost {
  host: string
  user?: string
  port?: number
}

export function parseProxyJump(value: string): JumpHost[] | 'none' {
  if (value.trim().toLowerCase() === 'none') return 'none'
  return value.split(',').map((part) => {
    const text = part.trim()
    const at = text.lastIndexOf('@')
    const user = at >= 0 ? text.slice(0, at) : undefined
    const rest = at >= 0 ? text.slice(at + 1) : text
    const bracket = /^\[(.+)\](?::(\d+))?$/.exec(rest)
    const colon = /^([^:]+):(\d+)$/.exec(rest)
    const host = bracket?.[1] ?? colon?.[1] ?? rest
    const port = Number(bracket?.[2] ?? colon?.[2])
    return { host, ...(user && { user }), ...(port && { port }) }
  })
}

/** Variables of the inventory that matter for SSH. */
export interface InventoryConnectionVars {
  ansible_host?: unknown
  ansible_user?: unknown
  ansible_port?: unknown
  ansible_ssh_private_key_file?: unknown
  ansible_ssh_common_args?: unknown
  ansible_password?: unknown
  ansible_ssh_pass?: unknown
}

export type Origin = 'inventory' | 'ssh-config' | 'default'

export interface SshConnection {
  /** The name the inventory uses. */
  name: string
  host: string
  port: number
  user: string
  identityFiles: string[]
  proxyJump: JumpHost[]
  password?: string
  /** Where each value came from, for the host detail. */
  origin: { host: Origin; port: Origin; user: Origin; identityFiles: Origin; proxyJump: Origin }
  /** Parts of `ansible_ssh_common_args` that are not understood. */
  unsupported: string[]
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim()
    ? value.trim()
    : typeof value === 'number'
      ? String(value)
      : undefined

/** Only `-J` / `-o ProxyJump=` is evaluated from `ansible_ssh_common_args`; anything else is reported. */
export function proxyJumpFromArgs(args: string): { jump?: string; unsupported: string[] } {
  const tokens = args.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []
  const unsupported: string[] = []
  let jump: string | undefined
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!.replace(/^["']|["']$/g, '')
    if (token === '-J' && tokens[i + 1]) jump = tokens[++i]!.replace(/^["']|["']$/g, '')
    else if (token.startsWith('-J') && token.length > 2) jump = token.slice(2)
    else if (/^-o$/i.test(token) && tokens[i + 1]) {
      const option = tokens[++i]!.replace(/^["']|["']$/g, '')
      const m = /^ProxyJump[=\s](.+)$/i.exec(option)
      if (m) jump = m[1]!
      else unsupported.push(`-o ${option}`)
    } else if (/^-oProxyJump=/i.test(token)) jump = token.slice(token.indexOf('=') + 1)
    else if (/^-o.+/.test(token)) unsupported.push(token)
    else unsupported.push(token)
  }
  return { ...(jump && { jump }), unsupported }
}

export function mergeConnection(
  name: string,
  vars: InventoryConnectionVars,
  sshConfig: string,
  defaultUser: string,
): SshConnection {
  const config = sshConfigFor(sshConfig, name)
  const inventoryHost = text(vars.ansible_host)
  // ssh_config is looked up under the name the user types: the inventory name, then the address.
  const configByAddress = inventoryHost ? sshConfigFor(sshConfig, inventoryHost) : undefined
  const fromConfig = (pick: (c: SshConfigValues) => string | number | undefined) =>
    pick(config) ?? (configByAddress ? pick(configByAddress) : undefined)

  const origin: SshConnection['origin'] = {
    host: 'default',
    port: 'default',
    user: 'default',
    identityFiles: 'default',
    proxyJump: 'default',
  }

  let host = name
  if (inventoryHost) {
    host = inventoryHost
    origin.host = 'inventory'
  } else if (config.hostName) {
    host = config.hostName
    origin.host = 'ssh-config'
  }

  let port = 22
  const inventoryPort = Number(text(vars.ansible_port))
  if (Number.isInteger(inventoryPort) && inventoryPort > 0 && inventoryPort < 65536) {
    port = inventoryPort
    origin.port = 'inventory'
  } else {
    const configured = fromConfig((c) => c.port)
    if (typeof configured === 'number') {
      port = configured
      origin.port = 'ssh-config'
    }
  }

  let user = defaultUser
  const inventoryUser = text(vars.ansible_user)
  if (inventoryUser) {
    user = inventoryUser
    origin.user = 'inventory'
  } else {
    const configured = fromConfig((c) => c.user)
    if (typeof configured === 'string') {
      user = configured
      origin.user = 'ssh-config'
    }
  }

  let identityFiles: string[] = []
  const inventoryKey = text(vars.ansible_ssh_private_key_file)
  if (inventoryKey) {
    identityFiles = [inventoryKey]
    origin.identityFiles = 'inventory'
  } else {
    const configured = config.identityFiles.length
      ? config.identityFiles
      : (configByAddress?.identityFiles ?? [])
    if (configured.length) {
      identityFiles = configured
      origin.identityFiles = 'ssh-config'
    }
  }

  let proxyJump: JumpHost[] = []
  let unsupported: string[] = []
  const args = text(vars.ansible_ssh_common_args)
  if (args) {
    const parsed = proxyJumpFromArgs(args)
    unsupported = parsed.unsupported
    if (parsed.jump) {
      const jumps = parseProxyJump(parsed.jump)
      if (jumps !== 'none') proxyJump = jumps
      origin.proxyJump = 'inventory'
    }
  }
  if (origin.proxyJump === 'default') {
    const configured = fromConfig((c) => c.proxyJump)
    if (typeof configured === 'string') {
      const jumps = parseProxyJump(configured)
      if (jumps !== 'none') proxyJump = jumps
      origin.proxyJump = 'ssh-config'
    }
  }

  const password = text(vars.ansible_password) ?? text(vars.ansible_ssh_pass)
  return {
    name,
    host,
    port,
    user,
    identityFiles,
    proxyJump,
    ...(password && { password }),
    origin,
    unsupported,
  }
}
