import { describe, expect, it } from 'vitest'
import type { Finding } from '@shared/check'
import { withoutDocLines } from './doc-lines'

const finding = (path: string, line: number, rule = 'yaml[comments]'): Finding => ({
  source: 'lint',
  rule,
  severity: 'error',
  message: 'x',
  path,
  line,
})

const files: Record<string, string> = {
  'vars.yml': '---\n#| Doc *one*\n    #| Doc two\nweb_port: 80\n# plain comment\n',
  'notes.txt': '#| not yaml\n',
}
const read = (path: string) => Promise.resolve(files[path])

describe('withoutDocLines', () => {
  it('drops what was found on a #| line and keeps the rest', async () => {
    const kept = await withoutDocLines(
      [finding('vars.yml', 2), finding('vars.yml', 3, 'yaml[line-length]'), finding('vars.yml', 5)],
      read,
    )
    expect(kept.map((f) => f.line)).toEqual([5])
  })

  it('keeps findings of files it cannot read and of files that are no YAML', async () => {
    const all = [finding('gone.yml', 2), finding('notes.txt', 1)]
    expect(await withoutDocLines(all, read)).toEqual(all)
  })
})
