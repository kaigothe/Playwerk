import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { MAX_EDITABLE_BYTES } from '@shared/workspace'
import { WorkspaceError } from './actions'
import { ConflictError, NotAFileError, readTextFile, statFiles, writeTextFile } from './files'
import { UnsafePathError } from './safe-path'

let base: string
let root: string

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'playwerk-files-'))
  root = join(base, 'project')
  await mkdir(root)
})

describe('readTextFile', () => {
  it('reads a text file with its time and size', async () => {
    await writeFile(join(root, 'site.yml'), '- hosts: all\n')
    const file = await readTextFile(root, 'site.yml')
    expect(file).toMatchObject({ kind: 'text', content: '- hosts: all\n', size: 13, bom: false })
    expect(file.mtimeMs).toBeGreaterThan(0)
  })

  it('keeps umlauts, other scripts and line endings as they are', async () => {
    const text = 'name: Größe – 日本語\r\nzeile2\r\n'
    await writeFile(join(root, 'a.yml'), text)
    expect(await readTextFile(root, 'a.yml')).toMatchObject({ kind: 'text', content: text })
  })

  it('notes a byte order mark and leaves it out of the content', async () => {
    await writeFile(
      join(root, 'bom.yml'),
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('a: 1\n')]),
    )
    expect(await readTextFile(root, 'bom.yml')).toMatchObject({
      kind: 'text',
      content: 'a: 1\n',
      bom: true,
    })
  })

  it('reads an empty file', async () => {
    await writeFile(join(root, 'empty'), '')
    expect(await readTextFile(root, 'empty')).toMatchObject({ kind: 'text', content: '', size: 0 })
  })

  it('reports a vault file without sending its content', async () => {
    await writeFile(join(root, 'vault.yml'), '$ANSIBLE_VAULT;1.1;AES256\n6162636465\n')
    const file = await readTextFile(root, 'vault.yml')
    expect(file.kind).toBe('vault')
    expect(file).not.toHaveProperty('content')
  })

  it('reports binary data, and text that is not UTF-8, as binary', async () => {
    await writeFile(join(root, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13]))
    await writeFile(join(root, 'latin1.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9])) // "café" in Latin-1
    expect((await readTextFile(root, 'image.png')).kind).toBe('binary')
    expect((await readTextFile(root, 'latin1.txt')).kind).toBe('binary')
  })

  it('reports a file that is too large without reading it', async () => {
    await writeFile(join(root, 'big.log'), Buffer.alloc(MAX_EDITABLE_BYTES + 1, 'a'))
    const file = await readTextFile(root, 'big.log')
    expect(file).toMatchObject({ kind: 'too-large', size: MAX_EDITABLE_BYTES + 1 })
    expect(file).not.toHaveProperty('content')
  })

  it('fails for a missing file, a folder, and paths outside the project', async () => {
    await mkdir(join(root, 'dir'))
    await expect(readTextFile(root, 'nope.yml')).rejects.toBeInstanceOf(WorkspaceError)
    await expect(readTextFile(root, 'dir')).rejects.toBeInstanceOf(NotAFileError)
    await expect(readTextFile(root, '../outside')).rejects.toBeInstanceOf(UnsafePathError)
    await expect(readTextFile(root, '/etc/passwd')).rejects.toBeInstanceOf(UnsafePathError)
  })

  it('does not follow a link out of the project', async () => {
    await writeFile(join(base, 'secret.txt'), 'secret')
    await symlink(join(base, 'secret.txt'), join(root, 'link.txt'))
    await expect(readTextFile(root, 'link.txt')).rejects.toBeInstanceOf(UnsafePathError)
  })
})

describe('writeTextFile', () => {
  it('writes the content and returns the new time and size', async () => {
    await writeFile(join(root, 'site.yml'), 'old')
    const result = await writeTextFile(root, 'site.yml', 'new content ü')
    expect(await readFile(join(root, 'site.yml'), 'utf8')).toBe('new content ü')
    expect(result.size).toBe(Buffer.byteLength('new content ü'))
    expect(result.mtimeMs).toBe((await stat(join(root, 'site.yml'))).mtimeMs)
  })

  it('creates a file, and the folders on the way, that did not exist', async () => {
    await writeTextFile(root, 'roles/web/tasks/main.yml', '- debug: msg=hi\n')
    expect(await readFile(join(root, 'roles/web/tasks/main.yml'), 'utf8')).toBe('- debug: msg=hi\n')
  })

  it('leaves no temporary file behind', async () => {
    await writeFile(join(root, 'a.yml'), 'x')
    await writeTextFile(root, 'a.yml', 'y')
    expect(await readdir(root)).toEqual(['a.yml'])
  })

  it('keeps the permissions of the file, so a script stays executable', async () => {
    await writeFile(join(root, 'run.sh'), '#!/bin/sh\n')
    await chmod(join(root, 'run.sh'), 0o755)
    await writeTextFile(root, 'run.sh', '#!/bin/sh\necho hi\n')
    expect((await stat(join(root, 'run.sh'))).mode & 0o777).toBe(0o755)
  })

  it('writes the byte order mark back when the file had one', async () => {
    await writeTextFile(root, 'bom.yml', 'a: 1\n', { bom: true })
    const bytes = await readFile(join(root, 'bom.yml'))
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(bytes.subarray(3).toString()).toBe('a: 1\n')
  })

  it('writes through a link that stays inside the project instead of replacing it', async () => {
    await writeFile(join(root, 'real.yml'), 'old')
    await symlink(join(root, 'real.yml'), join(root, 'link.yml'))
    await writeTextFile(root, 'link.yml', 'new')
    expect(await readFile(join(root, 'real.yml'), 'utf8')).toBe('new')
    expect((await stat(join(root, 'link.yml'))).isSymbolicLink()).toBe(false) // stat follows
    expect(await readdir(root)).toEqual(['link.yml', 'real.yml'])
  })

  describe('lost updates', () => {
    it('writes when the file is as it was read', async () => {
      await writeFile(join(root, 'a.yml'), 'x')
      const { mtimeMs } = await stat(join(root, 'a.yml'))
      await expect(
        writeTextFile(root, 'a.yml', 'y', { expectedMtimeMs: mtimeMs }),
      ).resolves.toBeDefined()
    })

    it('refuses when someone else changed the file, and leaves it alone', async () => {
      await writeFile(join(root, 'a.yml'), 'mine-before')
      const seen = (await stat(join(root, 'a.yml'))).mtimeMs
      await writeFile(join(root, 'a.yml'), 'changed by someone else')
      await utimes(join(root, 'a.yml'), new Date(), new Date(Date.now() + 5000))

      await expect(
        writeTextFile(root, 'a.yml', 'mine', { expectedMtimeMs: seen }),
      ).rejects.toBeInstanceOf(ConflictError)
      expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('changed by someone else')
    })

    it('overwrites on purpose when no time is given', async () => {
      await writeFile(join(root, 'a.yml'), 'theirs')
      await writeTextFile(root, 'a.yml', 'mine')
      expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('mine')
    })
  })

  it('refuses .git, paths outside the project, folders, and links that lead out', async () => {
    await mkdir(join(root, 'dir'))
    await writeFile(join(base, 'outside.txt'), 'o')
    await symlink(join(base, 'outside.txt'), join(root, 'escape.txt'))
    await expect(writeTextFile(root, '.git/config', 'x')).rejects.toBeInstanceOf(UnsafePathError)
    await expect(writeTextFile(root, '../evil.yml', 'x')).rejects.toBeInstanceOf(UnsafePathError)
    await expect(writeTextFile(root, 'dir', 'x')).rejects.toBeInstanceOf(NotAFileError)
    await expect(writeTextFile(root, 'escape.txt', 'x')).rejects.toBeInstanceOf(UnsafePathError)
    expect(await readFile(join(base, 'outside.txt'), 'utf8')).toBe('o')
  })
})

describe('statFiles', () => {
  it('gives time and size of existing files, and null for what is gone or not allowed', async () => {
    await writeFile(join(root, 'a.yml'), 'abc')
    const result = await statFiles(root, ['a.yml', 'gone.yml', '../outside', '/etc/passwd'])
    expect(result['a.yml']).toMatchObject({ size: 3 })
    expect(result['gone.yml']).toBeNull()
    expect(result['../outside']).toBeNull()
    expect(result['/etc/passwd']).toBeNull()
  })

  it('answers for an empty list', async () => {
    expect(await statFiles(root, [])).toEqual({})
  })
})
