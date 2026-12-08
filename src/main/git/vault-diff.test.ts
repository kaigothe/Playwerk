import { describe, expect, it } from 'vitest'
import type { DecryptValueResult } from '@shared/vault'
import { MASK, maskLine, vaultDiff } from './vault-diff'

// A made-up secret, put together here so no real-looking value sits in the source.
const SECRET_A = ['test', 'secret', 'alpha'].join('-')
const SECRET_B = ['test', 'secret', 'bravo'].join('-')

/** "Encrypts" by writing the text after a vault header; `decrypt` reads it back. */
const HEADER = '$ANSIBLE_VAULT;1.1;AES256'
const seal = (plain: string) => `${HEADER}\n${Buffer.from(plain).toString('hex')}\n`
const open = (cipher: string): string | undefined => {
  const body = cipher
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('$'))
  return body.length === 0 ? undefined : Buffer.from(body.join('').trim(), 'hex').toString()
}
const inline = (name: string, plain: string, indent = '') =>
  `${indent}${name}: !vault |\n${indent}  ${HEADER}\n${indent}  ${Buffer.from(plain).toString('hex')}\n`

const unlocked = {
  decrypt: (cipher: string): Promise<DecryptValueResult> => {
    const text = open(cipher)
    return Promise.resolve(text === undefined ? { status: 'invalid' } : { status: 'ok', text })
  },
}
const locked = {
  decrypt: (): Promise<DecryptValueResult> => Promise.resolve({ status: 'locked', id: 'default' }),
}

describe('maskLine', () => {
  it('keeps keys and structure, hides values', () => {
    expect(maskLine('db_password: hunter')).toBe(`db_password: ${MASK}`)
    expect(maskLine('  nested:')).toBe('  nested:')
    expect(maskLine('- item')).toBe(`- ${MASK}`)
    expect(maskLine('---')).toBe('---')
    expect(maskLine('')).toBe('')
    expect(maskLine('key: |')).toBe('key: |')
    expect(maskLine('    block scalar content')).toBe(`    ${MASK}`)
    expect(maskLine('# a comment with data')).toBe(`${MASK}`)
  })
})

describe('vaultDiff', () => {
  it('says plain for files without anything encrypted', async () => {
    expect(await vaultDiff('a: 1\n', 'a: 2\n', unlocked, false)).toEqual({ status: 'plain' })
  })

  it('shows a fully encrypted file with its values hidden, and a changed value as changed', async () => {
    const before = seal(`user: admin\npassword: ${SECRET_A}\nport: 22\n`)
    const after = seal(`user: admin\npassword: ${SECRET_B}\nport: 22\n`)
    const result = await vaultDiff(before, after, unlocked, false)
    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.encrypted).toBe('file')
    expect(result.diff.status).toBe('text')
    if (result.diff.status !== 'text') return
    const lines = result.diff.hunks.flatMap((hunk) => hunk.lines)
    expect(lines.filter((line) => line.type === 'del').map((line) => line.text)).toEqual([
      `password: ${MASK}`,
    ])
    expect(lines.filter((line) => line.type === 'add').map((line) => line.text)).toEqual([
      `password: ${MASK}`,
    ])
    expect(lines.some((line) => line.type === 'context' && line.text === `user: ${MASK}`)).toBe(
      true,
    )
    expect(result.diff.additions).toBe(1)
    // No secret in the answer that goes to the window.
    const wire = JSON.stringify(result)
    expect(wire).not.toContain(SECRET_A)
    expect(wire).not.toContain(SECRET_B)
  })

  it('shows the values only when asked to', async () => {
    const before = seal(`password: ${SECRET_A}\n`)
    const after = seal(`password: ${SECRET_B}\n`)
    const result = await vaultDiff(before, after, unlocked, true)
    expect(result).toMatchObject({ status: 'ok', revealed: true })
    expect(JSON.stringify(result)).toContain(SECRET_B)
  })

  it('reports no change for equal contents even if the encryption differs', async () => {
    const plain = `password: ${SECRET_A}\n`
    const result = await vaultDiff(
      seal(plain),
      `${HEADER}\n${Buffer.from(plain).toString('hex')}\n\n`,
      unlocked,
      false,
    )
    expect(result).toMatchObject({ status: 'ok', diff: { status: 'empty' } })
  })

  it('handles a file that was just encrypted and a new encrypted file', async () => {
    const plain = `password: ${SECRET_A}\n`
    const encrypted = await vaultDiff(plain, seal(plain), unlocked, false)
    expect(encrypted).toMatchObject({ status: 'ok', diff: { status: 'empty' } })
    const added = await vaultDiff(undefined, seal(plain), unlocked, false)
    expect(added).toMatchObject({ status: 'ok', diff: { status: 'text', deletions: 0 } })
    expect(JSON.stringify(added)).not.toContain(SECRET_A)
  })

  it('asks for the unlock when the vault is locked', async () => {
    expect(await vaultDiff(seal('a: 1\n'), seal('a: 2\n'), locked, false)).toEqual({
      status: 'locked',
      id: 'default',
    })
  })

  it('hides inline !vault values in a normal YAML file and keeps the rest of the diff', async () => {
    const before = `name: web\n${inline('db_password', SECRET_A)}port: 22\n${inline('api_key', SECRET_A)}`
    const after = `name: web2\n${inline('db_password', SECRET_B)}port: 22\n${inline('api_key', SECRET_A)}`
    const result = await vaultDiff(before, after, unlocked, false)
    expect(result).toMatchObject({ status: 'ok', encrypted: 'values', lockedIds: [] })
    if (result.status !== 'ok' || result.diff.status !== 'text') throw new Error('no diff')
    const lines = result.diff.hunks.flatMap((hunk) => hunk.lines)
    const changed = lines
      .filter((line) => line.type !== 'context')
      .map((line) => `${line.type} ${line.text}`)
    // Neighbouring changes form one block, deleted lines first, as in `git diff`.
    expect(changed).toEqual([
      'del name: web',
      `del db_password: ${MASK}`,
      'add name: web2',
      `add db_password: ${MASK}`,
    ])
    expect(JSON.stringify(result)).not.toContain(SECRET_A)
    expect(JSON.stringify(result)).not.toContain(SECRET_B)
    // The unchanged api_key is not in the diff as a change.
    expect(changed.join('\n')).not.toContain('api_key')
  })

  it('shows locked inline values as changed blobs and names the vault', async () => {
    const before = `${inline('db_password', SECRET_A)}`
    const after = `${inline('db_password', SECRET_B)}`
    const result = await vaultDiff(before, after, locked, false)
    expect(result).toMatchObject({ status: 'ok', lockedIds: ['default'] })
    if (result.status !== 'ok' || result.diff.status !== 'text') throw new Error('no diff')
    expect(result.diff.additions).toBe(1)
    expect(result.diff.hunks[0]!.lines.map((line) => line.text).join('\n')).toContain('(encrypted)')
  })

  it('numbers the lines of the file, also after a multi-line vault block', async () => {
    const before = `${inline('a', SECRET_A)}x: 1\n`
    const after = `${inline('a', SECRET_A)}x: 2\n`
    const result = await vaultDiff(before, after, unlocked, false)
    if (result.status !== 'ok' || result.diff.status !== 'text') throw new Error('no diff')
    const del = result.diff.hunks[0]!.lines.find((line) => line.type === 'del')!
    expect(del.oldNo).toBe(4)
  })
})
