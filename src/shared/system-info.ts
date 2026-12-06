/*
 * What a Linux server reports about itself right now (M3-06): load, memory, disks, uptime. One
 * command prints a few /proc files and `df`, separated by marker lines, and this reads the
 * output. Pure text in, numbers out; works for Debian, RHEL and BusyBox (Alpine).
 */

export interface DiskUsage {
  filesystem: string
  mount: string
  sizeKb: number
  usedKb: number
  availableKb: number
  /** Percent used, as `df` prints it. */
  usedPercent: number
}

export interface SystemSample {
  /** Load average over 1, 5 and 15 minutes. */
  load: [number, number, number]
  /** Number of processors (for judging the load). */
  cpus: number
  memory: {
    totalKb: number
    /** What programs can still get: MemAvailable, or free + buffers + cache on old kernels. */
    availableKb: number
    swapTotalKb: number
    swapFreeKb: number
  }
  disks: DiskUsage[]
  uptimeSeconds: number
  kernel: string
}

export type SystemSampleResult =
  | { status: 'ok'; sample: SystemSample }
  | { status: 'unsupported'; system: string }
  | { status: 'unreadable' }

/** The answer of the main process: the values, or why they could not be read. */
export type SystemSampleReply =
  SystemSampleResult | { status: 'error'; code: string; message: string }

const MARK = '##playwerk:'

/** The command run on the server: each part after a marker line, errors silenced. */
export const SYSTEM_SAMPLE_COMMAND = [
  `echo '${MARK}uname'; uname -s -r 2>/dev/null`,
  `echo '${MARK}loadavg'; cat /proc/loadavg 2>/dev/null`,
  `echo '${MARK}meminfo'; cat /proc/meminfo 2>/dev/null`,
  `echo '${MARK}uptime'; cat /proc/uptime 2>/dev/null`,
  `echo '${MARK}nproc'; (nproc 2>/dev/null || grep -c '^processor' /proc/cpuinfo 2>/dev/null)`,
  `echo '${MARK}df'; df -P -k 2>/dev/null`,
].join('; ')

function sections(output: string): Map<string, string[]> {
  const found = new Map<string, string[]>()
  let current: string[] | undefined
  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith(MARK)) {
      current = []
      found.set(line.slice(MARK.length).trim(), current)
    } else current?.push(line)
  }
  return found
}

/** Real disks only: not the in-memory and system file systems. */
const PSEUDO = /^(tmpfs|devtmpfs|overlay|squashfs|proc|sysfs|cgroup|none|shm|udev|efivarfs)$/

export function parseDisks(lines: string[]): DiskUsage[] {
  const disks: DiskUsage[] = []
  for (const line of lines.slice(1)) {
    // Filesystem 1024-blocks Used Available Capacity Mounted on
    const parts = line.trim().split(/\s+/)
    if (parts.length < 6) continue
    const [filesystem, size, used, available, capacity] = parts
    const mount = parts.slice(5).join(' ')
    if (!filesystem || PSEUDO.test(filesystem)) continue
    const sizeKb = Number(size)
    if (!Number.isFinite(sizeKb) || sizeKb === 0) continue
    disks.push({
      filesystem,
      mount,
      sizeKb,
      usedKb: Number(used),
      availableKb: Number(available),
      usedPercent: Number.parseInt(capacity ?? '', 10),
    })
  }
  return disks
}

export function parseMeminfo(lines: string[]): SystemSample['memory'] | undefined {
  const values = new Map<string, number>()
  for (const line of lines) {
    const match = /^([A-Za-z_()]+):\s+(\d+)/.exec(line)
    if (match) values.set(match[1]!, Number(match[2]))
  }
  const total = values.get('MemTotal')
  if (total === undefined) return undefined
  // Old kernels (and some BusyBox systems) have no MemAvailable.
  const available =
    values.get('MemAvailable') ??
    (values.get('MemFree') ?? 0) + (values.get('Buffers') ?? 0) + (values.get('Cached') ?? 0)
  return {
    totalKb: total,
    availableKb: available,
    swapTotalKb: values.get('SwapTotal') ?? 0,
    swapFreeKb: values.get('SwapFree') ?? 0,
  }
}

export function parseSystemSample(output: string): SystemSampleResult {
  const parts = sections(output)
  const uname = parts.get('uname')?.[0]?.trim() ?? ''
  const [system, kernel = ''] = uname.split(/\s+/)
  if (system && system !== 'Linux') return { status: 'unsupported', system }
  const load = parts.get('loadavg')?.[0]?.trim().split(/\s+/).slice(0, 3).map(Number)
  const memory = parseMeminfo(parts.get('meminfo') ?? [])
  const uptime = Number(parts.get('uptime')?.[0]?.trim().split(/\s+/)[0])
  if (!load || load.length < 3 || load.some((n) => !Number.isFinite(n)) || !memory)
    return { status: 'unreadable' }
  const cpus = Number.parseInt(parts.get('nproc')?.[0]?.trim() ?? '', 10)
  return {
    status: 'ok',
    sample: {
      load: [load[0]!, load[1]!, load[2]!],
      cpus: Number.isFinite(cpus) && cpus > 0 ? cpus : 1,
      memory,
      disks: parseDisks(parts.get('df') ?? []),
      uptimeSeconds: Number.isFinite(uptime) ? uptime : 0,
      kernel,
    },
  }
}

/** What Ansible's facts say about a server and stays the same (system, hardware, network). */
export interface StaticFacts {
  system: string
  kernel: string
  architecture: string
  processor: string
  cpus: number | undefined
  memoryMb: number | undefined
  hostname: string
  addresses: string[]
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

export function staticFacts(facts: Record<string, unknown>): StaticFacts {
  const processor = Array.isArray(facts['ansible_processor'])
    ? facts['ansible_processor'].filter((p): p is string => typeof p === 'string')
    : []
  // ansible_processor lists "0", "GenuineIntel", "Model name" per core: the names are the odd ones.
  const model =
    processor.filter((p) => !/^\d+$/.test(p) && !/^(Genuine|Authentic)/.test(p))[0] ?? ''
  const addresses = Array.isArray(facts['ansible_all_ipv4_addresses'])
    ? facts['ansible_all_ipv4_addresses'].filter((a): a is string => typeof a === 'string')
    : []
  const distribution = [
    text(facts['ansible_distribution']),
    text(facts['ansible_distribution_version']),
  ]
    .filter(Boolean)
    .join(' ')
  return {
    system: distribution || text(facts['ansible_system']),
    kernel: text(facts['ansible_kernel']),
    architecture: text(facts['ansible_architecture']),
    processor: model,
    cpus:
      typeof facts['ansible_processor_vcpus'] === 'number'
        ? facts['ansible_processor_vcpus']
        : undefined,
    memoryMb:
      typeof facts['ansible_memtotal_mb'] === 'number' ? facts['ansible_memtotal_mb'] : undefined,
    hostname: text(facts['ansible_fqdn']) || text(facts['ansible_hostname']),
    addresses,
  }
}

/** `3 days, 4 hours` style text for the uptime. */
export function formatUptime(seconds: number): { days: number; hours: number; minutes: number } {
  const total = Math.max(0, Math.floor(seconds))
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
  }
}
