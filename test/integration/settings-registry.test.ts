import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  defaultSettingValues,
  patchShape,
  settingCategories,
  settingDefs as exactDefs,
  storedShape,
  type SettingDef,
  valueDefs,
} from '../../src/shared/settings/registry'

/** The entries as the general type (the exact one only knows the properties each entry has). */
const settingDefs: readonly SettingDef[] = exactDefs

const locale = (language: string): unknown =>
  JSON.parse(
    readFileSync(
      resolve(import.meta.dirname, `../../src/renderer/src/i18n/locales/${language}.json`),
      'utf8',
    ),
  )

function has(texts: unknown, key: string): boolean {
  let node = texts
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null || !(part in node)) return false
    node = (node as Record<string, unknown>)[part]
  }
  return typeof node === 'string'
}

describe('the settings registry', () => {
  it('gives the same defaults as the settings had before it was introduced', () => {
    expect(defaultSettingValues()).toEqual({
      theme: 'dark',
      language: 'de',
      learnMode: false,
      runInTray: true,
      autostart: false,
      trimTrailingWhitespace: true,
      autoSave: 'off',
      autoSaveDelayMs: 1000,
      autoSaveWhenNoErrors: false,
      renderDocBlocks: true,
      recordingRetentionDays: 90,
      runHistoryDays: 90,
      monitorAlerts: true,
      monitorLimits: {
        disk: { enabled: true, percent: 90 },
        mem: { enabled: true, percent: 90 },
        cpu: { enabled: true, percent: 90 },
      },
      gitAutoFetch: true,
      aiSearch: true,
      explorerWidth: 248,
      builderPaletteWidth: 256,
      builderPropertiesWidth: 288,
    })
  })

  it('fills the defaults into an empty saved file and keeps the text setting open', () => {
    const parsed = z.object(storedShape()).parse({})
    expect(parsed).toMatchObject(defaultSettingValues())
    expect(parsed).not.toHaveProperty('ansibleBinDir')
  })

  it('checks every change like the old hand-written schema did', () => {
    const patch = z.object(patchShape())
    expect(patch.parse({})).toEqual({})
    expect(patch.parse({ ansibleBinDir: null })).toEqual({ ansibleBinDir: null })
    for (const bad of [
      { theme: 'blue' },
      { language: 'fr' },
      { autoSave: 'sometimes' },
      { autoSaveDelayMs: 199 },
      { autoSaveDelayMs: 60_001 },
      { recordingRetentionDays: 0 },
      { runHistoryDays: 3651 },
      { explorerWidth: 179 },
      { explorerWidth: 2001 },
      { gitAutoFetch: 'yes' },
      { ansibleBinDir: '' },
      { monitorLimits: { disk: { enabled: true, percent: 49 }, mem: {}, cpu: {} } },
    ])
      expect(patch.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
    expect(patch.safeParse({ autoSaveDelayMs: 200 }).success).toBe(true)
    expect(patch.safeParse({ autoSaveDelayMs: 60_000 }).success).toBe(true)
  })

  it('has unique keys, a known category and a title and description in German and English', () => {
    const keys = settingDefs.map((def) => def.key)
    expect(new Set(keys).size).toBe(keys.length)
    const categories = settingCategories.map((category) => category.key as string)
    for (const language of ['de', 'en']) {
      const texts = locale(language)
      for (const category of settingCategories)
        expect(has(texts, category.titleKey), `${language}: ${category.titleKey}`).toBe(true)
      for (const def of settingDefs) {
        expect(categories, def.key).toContain(def.category)
        expect(has(texts, def.titleKey), `${language}: ${def.titleKey}`).toBe(true)
        if (def.descriptionKey)
          expect(has(texts, def.descriptionKey), `${language}: ${def.descriptionKey}`).toBe(true)
        if ('unitKey' in def && def.unitKey)
          expect(has(texts, def.unitKey), `${language}: ${def.unitKey}`).toBe(true)
        if (def.type === 'enum' && def.optionDescriptionPrefix)
          for (const option of def.options)
            expect(
              has(texts, `${def.optionDescriptionPrefix}.${option}`),
              `${language}: ${def.optionDescriptionPrefix}.${option}`,
            ).toBe(true)
        if (def.type === 'enum')
          for (const option of def.options)
            expect(
              has(texts, `${def.optionKeyPrefix}.${option}`),
              `${language}: ${def.optionKeyPrefix}.${option}`,
            ).toBe(true)
      }
    }
  })

  it('refers only to settings that exist', () => {
    const keys = new Set(settingDefs.map((def) => def.key as string))
    for (const def of settingDefs) {
      if (def.when) expect(keys, `${def.key} depends on ${def.when.key}`).toContain(def.when.key)
    }
  })

  it('has a default inside its own limits', () => {
    for (const def of valueDefs)
      if (def.type === 'number') {
        expect(def.default).toBeGreaterThanOrEqual(def.min)
        expect(def.default).toBeLessThanOrEqual(def.max)
      } else if (def.type === 'enum') expect(def.options).toContain(def.default)
  })
})
