import { describe, expect, it } from 'vitest'
import { collectCommands, registerCommands, type PaletteItem } from './registry'

const command = (id: string): PaletteItem => ({
  id,
  kind: 'command',
  title: id,
  category: 'Befehl',
  run: () => undefined,
})

describe('command registry', () => {
  it('collects what the areas put in, asks the sources each time, and lets one go again', () => {
    let editorHasFile = false
    const remove = registerCommands('test-editor', () => [
      command('test:a'),
      ...(editorHasFile ? [command('test:save')] : []),
    ])
    const removeOther = registerCommands('test-run', () => [command('test:run')])
    const ids = () =>
      collectCommands()
        .map((c) => c.id)
        .filter((id) => id.startsWith('test:'))
    expect(ids()).toEqual(['test:a', 'test:run'])
    editorHasFile = true
    expect(ids()).toEqual(['test:a', 'test:save', 'test:run'])
    remove()
    expect(ids()).toEqual(['test:run'])
    removeOther()
    expect(ids()).toEqual([])
  })

  it('replaces a source that is registered again under the same name', () => {
    registerCommands('test-x', () => [command('test:old')])
    const remove = registerCommands('test-x', () => [command('test:new')])
    expect(
      collectCommands()
        .filter((c) => c.id.startsWith('test:'))
        .map((c) => c.id),
    ).toEqual(['test:new'])
    remove()
  })
})
