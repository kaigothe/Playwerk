import { describe, expect, it } from 'vitest'
import { decodeWslOutput, isUsableDistro, parseDistroList, parseDistroTable } from './wsl-list'

const utf16 = (text: string) =>
  Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])

describe('decodeWslOutput', () => {
  it('reads what wsl.exe prints: UTF-16 with a byte order mark and Windows line ends', () => {
    expect(decodeWslOutput(utf16('Ubuntu\r\nDebian\r\n'))).toBe('Ubuntu\nDebian\n')
  })

  it('reads UTF-16 without a mark, and plain UTF-8 (a newer wsl.exe, or a command in the distribution)', () => {
    expect(decodeWslOutput(Buffer.from('Ubuntu\r\n', 'utf16le'))).toBe('Ubuntu\n')
    expect(decodeWslOutput(Buffer.from('ansible [core 2.17]\n', 'utf8'))).toBe(
      'ansible [core 2.17]\n',
    )
  })

  it('copes with nothing', () => {
    expect(decodeWslOutput(Buffer.alloc(0))).toBe('')
  })
})

describe('parseDistroList', () => {
  it('lists the names, one per line, also with spaces in them', () => {
    expect(parseDistroList('Ubuntu-22.04\nopenSUSE Leap 15\n\n')).toEqual([
      'Ubuntu-22.04',
      'openSUSE Leap 15',
    ])
    expect(parseDistroList('')).toEqual([])
  })
})

describe('parseDistroTable', () => {
  it('reads name, state, version and which one is the default', () => {
    const table = `  NAME                   STATE           VERSION
* Ubuntu                 Running         2
  Debian                 Stopped         1
  docker-desktop         Running         2
`
    expect(parseDistroTable(table)).toEqual([
      { name: 'Ubuntu', state: 'Running', version: 2, isDefault: true },
      { name: 'Debian', state: 'Stopped', version: 1, isDefault: false },
      { name: 'docker-desktop', state: 'Running', version: 2, isDefault: false },
    ])
  })

  it('has nothing for an empty table or a message', () => {
    expect(parseDistroTable('')).toEqual([])
    expect(parseDistroTable('Windows Subsystem for Linux has no installed distributions.')).toEqual(
      [],
    )
  })
})

describe('isUsableDistro', () => {
  it('leaves out the distributions Docker Desktop makes for itself', () => {
    expect(isUsableDistro('Ubuntu')).toBe(true)
    expect(isUsableDistro('docker-desktop')).toBe(false)
    expect(isUsableDistro('docker-desktop-data')).toBe(false)
  })
})
