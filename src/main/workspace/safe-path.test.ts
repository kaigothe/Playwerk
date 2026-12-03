import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  assertNotProtected,
  assertValidName,
  normaliseRelative,
  resolveInside,
  UnsafePathError,
} from './safe-path'

let root: string
let outside: string

beforeAll(async () => {
  const base = await mkdtemp(join(tmpdir(), 'playwerk-safe-'))
  root = join(base, 'project')
  outside = join(base, 'outside')
  await mkdir(join(root, 'inside'), { recursive: true })
  await mkdir(outside)
  await writeFile(join(outside, 'secret.txt'), 'x')
  await symlink(outside, join(root, 'link-out'))
  await symlink(join(root, 'inside'), join(root, 'link-in'))
})

describe('normaliseRelative', () => {
  it.each([
    ['', ''],
    ['.', ''],
    ['a/b', 'a/b'],
    ['./a//b/', 'a/b'],
    ['a/./b', 'a/b'],
  ])('%j → %j', (input, expected) => {
    expect(normaliseRelative(input)).toBe(expected)
  })

  it.each([
    ['../x', 'outside'],
    ['a/../../x', 'outside'],
    ['..', 'outside'],
    ['/etc/passwd', 'absolute'],
    ['C:\\Windows', 'absolute'],
    ['a\0b', 'invalid-name'],
  ])('refuses %j (%s)', (input, reason) => {
    expect(() => normaliseRelative(input)).toThrow(UnsafePathError)
    try {
      normaliseRelative(input)
    } catch (error) {
      expect((error as UnsafePathError).reason).toBe(reason)
    }
  })
})

describe('resolveInside', () => {
  it('resolves paths in the project, also ones that do not exist yet', async () => {
    expect(await resolveInside(root, 'inside')).toBe(join(root, 'inside'))
    expect(await resolveInside(root, 'inside/new/deeper.yml')).toBe(
      join(root, 'inside/new/deeper.yml'),
    )
    expect(await resolveInside(root, '')).toBe(root)
  })

  it('follows a link that stays inside the project', async () => {
    await expect(resolveInside(root, 'link-in/file.yml')).resolves.toBeDefined()
  })

  it('refuses a link that leads out of the project, for existing and new paths', async () => {
    await expect(resolveInside(root, 'link-out')).rejects.toMatchObject({ reason: 'outside' })
    await expect(resolveInside(root, 'link-out/secret.txt')).rejects.toMatchObject({
      reason: 'outside',
    })
    await expect(resolveInside(root, 'link-out/new.txt')).rejects.toMatchObject({
      reason: 'outside',
    })
  })

  it('refuses ../ and absolute paths', async () => {
    await expect(resolveInside(root, '../outside/secret.txt')).rejects.toBeInstanceOf(
      UnsafePathError,
    )
    await expect(resolveInside(root, outside)).rejects.toMatchObject({ reason: 'absolute' })
  })
})

describe('assertNotProtected', () => {
  it('protects the project folder and everything in .git', () => {
    expect(() => assertNotProtected('')).toThrow(UnsafePathError)
    expect(() => assertNotProtected('.git')).toThrow(UnsafePathError)
    expect(() => assertNotProtected('.git/config')).toThrow(UnsafePathError)
    expect(() => assertNotProtected('sub/.git/HEAD')).toThrow(UnsafePathError)
  })

  it('allows normal paths, including ones that only look similar', () => {
    expect(() => assertNotProtected('site.yml')).not.toThrow()
    expect(() => assertNotProtected('.gitignore')).not.toThrow()
    expect(() => assertNotProtected('.github/workflows/ci.yml')).not.toThrow()
  })
})

describe('assertValidName', () => {
  it.each(['', '  ', '.', '..', 'a/b', 'a\\b', 'a\0b'])('refuses %j', (name) => {
    expect(() => assertValidName(name)).toThrow(UnsafePathError)
  })

  it.each(['site.yml', '.hidden', 'with space.txt', 'ünï.yml', 'a..b'])('accepts %j', (name) => {
    expect(() => assertValidName(name)).not.toThrow()
  })
})
