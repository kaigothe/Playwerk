import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { copyExampleProject } from './example'

let dir: string
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('copyExampleProject', () => {
  it('copies the project and never overwrites an earlier copy', async () => {
    dir = await mkdtemp(join(tmpdir(), 'pw-example-'))
    const source = join(process.cwd(), 'resources/example-project')
    const first = await copyExampleProject(source, join(dir, 'docs'))
    expect(await readFile(join(first, 'inventory/hosts.yml'), 'utf8')).toContain(
      'ansible_connection: local',
    )
    await writeFile(join(first, 'mine.txt'), 'changed')
    const second = await copyExampleProject(source, join(dir, 'docs'))
    expect(second).not.toBe(first)
    expect(second.endsWith('-2')).toBe(true)
    expect(await readFile(join(first, 'mine.txt'), 'utf8')).toBe('changed')
  })
})
