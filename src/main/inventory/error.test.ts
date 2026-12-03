import { describe, expect, it } from 'vitest'
import { describeInventoryError } from './error'

describe('describeInventoryError', () => {
  const root = '/work/proj'

  it('names the file (relative to the project) and line of a syntax error', () => {
    const stderr = `[WARNING]: Unable to parse /work/proj/inventory/hosts.yml as an inventory source
[ERROR]: Unable to parse /work/proj/inventory/hosts.yml
Syntax Error while loading YAML.
The error appears to be in '/work/proj/inventory/hosts.yml': line 7, column 3, but may be elsewhere.`
    expect(describeInventoryError(stderr, root)).toMatchObject({
      file: 'inventory/hosts.yml',
      line: 7,
    })
  })

  it('leaves out a file outside the project', () => {
    const info = describeInventoryError(
      "error appears to be in '/etc/x.yml': line 1, column 1",
      root,
    )
    expect(info.file).toBeUndefined()
  })

  it('takes the first line that says what went wrong, and shortens the project path', () => {
    const info = describeInventoryError('Traceback\n[ERROR]: Unable to read /work/proj/inv', root)
    expect(info.message).toBe('Unable to read ./inv')
  })

  it('has a message even for no output', () => {
    expect(describeInventoryError('', root).message).toMatch(/failed/)
  })
})
