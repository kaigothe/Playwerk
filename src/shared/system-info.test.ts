import { describe, expect, it } from 'vitest'
import { SYSTEM_SAMPLE_COMMAND, formatUptime, parseSystemSample, staticFacts } from './system-info'

const M = '##playwerk:'

const debian = `${M}uname
Linux 6.12.43+deb13-amd64
${M}loadavg
0.52 0.40 0.31 2/231 4567
${M}meminfo
MemTotal:        4046524 kB
MemFree:          812340 kB
MemAvailable:    2931244 kB
Buffers:          123400 kB
Cached:          1900000 kB
SwapTotal:       1048572 kB
SwapFree:        1048000 kB
${M}uptime
302512.33 598871.10
${M}nproc
4
${M}df
Filesystem     1024-blocks     Used Available Capacity Mounted on
overlay           61255492 20000000  41255492      33% /
tmpfs                65536        0     65536       0% /dev
/dev/vda1         61255492 20000000  41255492      33% /etc/hosts
/dev/sdb1           102400    51200     51200      50% /mnt/data disk
`

const rhel = `${M}uname
Linux 6.12.0-55.el10.x86_64
${M}loadavg
2.00 1.50 1.00 1/100 1
${M}meminfo
MemTotal:       16254540 kB
MemFree:         1000000 kB
MemAvailable:    9000000 kB
SwapTotal:             0 kB
SwapFree:              0 kB
${M}uptime
86400.00 1.00
${M}nproc
8
${M}df
Filesystem          1024-blocks     Used Available Capacity Mounted on
devtmpfs                   4096        0      4096       0% /dev
/dev/mapper/rl-root    52403200 10000000  42403200      20% /
/dev/vda1               1038336   250000    788336      25% /boot
`

// BusyBox: no nproc output through the first path, no MemAvailable, no Swap lines at all.
const alpine = `${M}uname
Linux 6.6.54-0-virt
${M}loadavg
0.00 0.01 0.05 1/60 200
${M}meminfo
MemTotal:         506864 kB
MemFree:          300000 kB
Buffers:           10000 kB
Cached:            90000 kB
${M}uptime
120.55 100.00
${M}nproc
2
${M}df
Filesystem           1024-blocks    Used Available Capacity Mounted on
/dev/vda3               8191416   500000   7691416   6% /
tmpfs                    253432        0    253432   0% /dev/shm
`

describe('parseSystemSample', () => {
  it('reads a Debian server: load, memory with MemAvailable, swap, uptime and real disks only', () => {
    const result = parseSystemSample(debian)
    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    const { sample } = result
    expect(sample.load).toEqual([0.52, 0.4, 0.31])
    expect(sample.cpus).toBe(4)
    expect(sample.kernel).toBe('6.12.43+deb13-amd64')
    expect(sample.memory).toEqual({
      totalKb: 4046524,
      availableKb: 2931244,
      swapTotalKb: 1048572,
      swapFreeKb: 1048000,
    })
    expect(sample.uptimeSeconds).toBeCloseTo(302512.33)
    // overlay and tmpfs are left out; a mount point with a space stays whole.
    expect(sample.disks.map((d) => d.mount)).toEqual(['/etc/hosts', '/mnt/data disk'])
    expect(sample.disks[1]).toMatchObject({ sizeKb: 102400, usedPercent: 50 })
  })

  it('reads RHEL: LVM volumes count, devtmpfs does not', () => {
    const result = parseSystemSample(rhel)
    if (result.status !== 'ok') throw new Error('not ok')
    expect(result.sample.disks.map((d) => d.mount)).toEqual(['/', '/boot'])
    expect(result.sample.memory.swapTotalKb).toBe(0)
    expect(result.sample.cpus).toBe(8)
  })

  it('reads Alpine/BusyBox: without MemAvailable it adds free, buffers and cache', () => {
    const result = parseSystemSample(alpine)
    if (result.status !== 'ok') throw new Error('not ok')
    expect(result.sample.memory.availableKb).toBe(300000 + 10000 + 90000)
    expect(result.sample.memory.swapTotalKb).toBe(0)
    expect(result.sample.disks.map((d) => d.mount)).toEqual(['/'])
  })

  it('says so for a system that is not Linux, and for output it cannot read', () => {
    expect(parseSystemSample(`${M}uname\nFreeBSD 14.0-RELEASE\n`)).toEqual({
      status: 'unsupported',
      system: 'FreeBSD',
    })
    expect(parseSystemSample('')).toEqual({ status: 'unreadable' })
    expect(parseSystemSample(`${M}uname\nLinux 6.1\n${M}loadavg\nnot numbers here\n`)).toEqual({
      status: 'unreadable',
    })
  })

  it('has one marker per part in the command', () => {
    for (const part of ['uname', 'loadavg', 'meminfo', 'uptime', 'nproc', 'df'])
      expect(SYSTEM_SAMPLE_COMMAND).toContain(`${M}${part}`)
  })
})

describe('staticFacts', () => {
  it('picks the fixed data out of Ansible facts', () => {
    expect(
      staticFacts({
        ansible_distribution: 'Debian',
        ansible_distribution_version: '13',
        ansible_kernel: '6.12.43',
        ansible_architecture: 'x86_64',
        ansible_processor: [
          '0',
          'GenuineIntel',
          'Intel(R) Xeon(R) CPU',
          '1',
          'GenuineIntel',
          'Intel(R) Xeon(R) CPU',
        ],
        ansible_processor_vcpus: 2,
        ansible_memtotal_mb: 3951,
        ansible_fqdn: 'web1.example.org',
        ansible_all_ipv4_addresses: ['10.0.0.5'],
      }),
    ).toEqual({
      system: 'Debian 13',
      kernel: '6.12.43',
      architecture: 'x86_64',
      processor: 'Intel(R) Xeon(R) CPU',
      cpus: 2,
      memoryMb: 3951,
      hostname: 'web1.example.org',
      addresses: ['10.0.0.5'],
    })
  })

  it('copes with missing facts', () => {
    expect(staticFacts({})).toMatchObject({ system: '', cpus: undefined, addresses: [] })
  })
})

describe('formatUptime', () => {
  it('splits seconds into days, hours and minutes', () => {
    expect(formatUptime(302512)).toEqual({ days: 3, hours: 12, minutes: 1 })
    expect(formatUptime(-5)).toEqual({ days: 0, hours: 0, minutes: 0 })
  })
})
