import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '..')
const monacoDir = resolve(root, 'node_modules/monaco-editor')

/** The side-effect imports of a file, as written. */
function importsOf(source: string): string[] {
  return [...source.matchAll(/^import ['"]([^'"]+)['"]/gm)].map((match) => match[1]!)
}

describe('monaco-features.ts', () => {
  const ours = importsOf(
    readFileSync(resolve(root, 'src/renderer/src/editor/monaco-features.ts'), 'utf8'),
  )

  it('is built for the version of Monaco that is installed and pinned', () => {
    const installed = JSON.parse(readFileSync(resolve(monacoDir, 'package.json'), 'utf8')).version
    const pinned = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).devDependencies[
      'monaco-editor'
    ]
    // An exact version, no ^ or ~: the feature list below must be checked on every update.
    expect(pinned).toBe(installed)
    expect(pinned).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it("lists every editor feature of Monaco's own editor.main.js, except languages and language services", () => {
    const main = readFileSync(resolve(monacoDir, 'esm/vs/editor/editor.main.js'), 'utf8')
    const wanted = importsOf(main)
      .filter(
        (path) => !path.includes('languages/definitions') && !path.includes('languages/features'),
      )
      .map((path) =>
        path.startsWith('./')
          ? `monaco-esm/editor/${path.slice(2)}`
          : `monaco-esm/${path.slice(3)}`,
      )
    // If this fails after an update, copy the new list into monaco-features.ts.
    expect(ours).toEqual(wanted)
  })

  it('does not pull in a language service or any language (those are registered one by one)', () => {
    expect(ours.filter((path) => path.includes('languages/'))).toEqual([])
  })

  it('every file it imports exists', () => {
    for (const path of ours) {
      const file = resolve(monacoDir, 'esm/vs', path.replace('monaco-esm/', ''))
      expect(() => readFileSync(file), path).not.toThrow()
    }
  })
})
