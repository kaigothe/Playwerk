import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import i18n from '@renderer/i18n'
import { EnvironmentProvider } from '@renderer/components/environment-context'
import type { SettingDef } from '@shared/settings/registry'
import { settingCategories, settingDefs } from '@shared/settings/registry'
import { customComponents } from './components'
import { SettingsPage } from './settings-page'

// A setting that exists only in this test: no code of the view knows it.
const testDef: SettingDef = {
  key: 'testFlag',
  type: 'boolean',
  category: 'git',
  titleKey: 'settings.gitAutoFetch',
  keywords: ['zebra-streifen'],
  default: false,
  testId: 'test-flag',
}
const testNumber: SettingDef = {
  key: 'testDays',
  type: 'number',
  category: 'git',
  titleKey: 'settings.retention',
  default: 5,
  min: 1,
  max: 10,
  unitKey: 'settings.unit.days',
  testId: 'test-days',
}

function Harness({
  initial = {},
  extra = [],
  onChange = () => undefined,
}: {
  initial?: Record<string, unknown>
  extra?: SettingDef[]
  onChange?: (key: string, value: unknown) => void
}) {
  const [values, setValues] = useState<Record<string, unknown>>(initial)
  return (
    <EnvironmentProvider>
      <SettingsPage
        defs={[...settingDefs, ...extra]}
        categories={settingCategories}
        values={values}
        components={customComponents}
        onChange={(key, value) => {
          onChange(key, value)
          setValues((current) => ({ ...current, [key]: value }))
        }}
      />
    </EnvironmentProvider>
  )
}

describe('SettingsPage', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('de')
  })

  it('shows a setting nobody wrote code for in its category, changes it and resets it', async () => {
    const onChange = vi.fn()
    render(<Harness extra={[testDef, testNumber]} onChange={onChange} />)
    const user = userEvent.setup()
    await user.click(screen.getByTestId('settings-category-git'))

    const flag = screen.getByTestId('test-flag')
    expect(flag).not.toBeChecked()
    expect(screen.queryByTestId('setting-modified-testFlag')).toBeNull()
    await user.click(flag)
    expect(onChange).toHaveBeenLastCalledWith('testFlag', true)
    expect(screen.getByTestId('setting-modified-testFlag')).toBeVisible()
    await user.click(screen.getByTestId('setting-reset-testFlag'))
    expect(onChange).toHaveBeenLastCalledWith('testFlag', false)
    expect(screen.queryByTestId('setting-modified-testFlag')).toBeNull()

    // A number takes only values within its limits, and shows its unit.
    const days = screen.getByTestId('test-days')
    expect(days).toHaveValue(5)
    expect(screen.getByTestId('setting-testDays')).toHaveTextContent('Tage')
    fireEvent.change(days, { target: { value: '11' } })
    expect(onChange).not.toHaveBeenCalledWith('testDays', 11)
    fireEvent.change(days, { target: { value: '7' } })
    expect(onChange).toHaveBeenLastCalledWith('testDays', 7)
  })

  it('finds a setting by its keyword across categories and lets it be changed in the list', async () => {
    const onChange = vi.fn()
    render(<Harness extra={[testDef]} onChange={onChange} />)
    const user = userEvent.setup()
    // The first category (general) is open; the setting lives in git.
    expect(screen.queryByTestId('test-flag')).toBeNull()
    await user.type(screen.getByTestId('settings-search'), 'zebra')
    await user.click(screen.getByTestId('test-flag'))
    expect(onChange).toHaveBeenLastCalledWith('testFlag', true)
    // Only categories with hits are listed, each with its number of hits.
    expect(screen.queryByTestId('settings-category-editor')).toBeNull()
    expect(screen.getByTestId('settings-count-git')).toHaveTextContent('1')
  })

  it('searches titles, descriptions, category names and umlauts, and highlights the match', async () => {
    render(<Harness />)
    const user = userEvent.setup()
    const search = screen.getByTestId('settings-search')

    await user.type(search, 'SPEICHERN')
    expect(screen.getByTestId('setting-autoSave')).toBeVisible()
    expect(
      screen.getAllByText('speichern', { selector: 'mark', exact: false }).length,
    ).toBeGreaterThan(0)

    await user.clear(search)
    await user.type(search, 'laeufe aufbewahren')
    expect(screen.getByTestId('setting-runHistoryDays')).toBeVisible()
    expect(screen.queryByTestId('setting-autoSave')).toBeNull()

    // The name of a category finds all its settings.
    await user.clear(search)
    await user.type(search, 'git')
    expect(screen.getByTestId('setting-gitAutoFetch')).toBeVisible()

    // Several words must all occur.
    await user.clear(search)
    await user.type(search, 'tage git')
    expect(screen.getByTestId('settings-empty')).toBeVisible()
  })

  it('says so when nothing is found, and Escape empties the search', async () => {
    render(<Harness />)
    const user = userEvent.setup()
    const search = screen.getByTestId('settings-search')
    await user.type(search, 'qqqqq')
    expect(screen.getByTestId('settings-empty')).toHaveTextContent('qqqqq')
    await user.keyboard('{Escape}')
    expect(search).toHaveValue('')
    expect(screen.queryByTestId('settings-empty')).toBeNull()
    expect(screen.getByTestId('setting-theme')).toBeVisible()
  })

  it('has the focus in the search at the start, and Ctrl+F brings it back', async () => {
    render(<Harness />)
    expect(screen.getByTestId('settings-search')).toHaveFocus()
    screen.getByTestId('settings-category-editor').focus()
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true })
    expect(screen.getByTestId('settings-search')).toHaveFocus()
  })

  it('dims the delay unless the mode is "after a pause", and hides what is switched off by another setting', async () => {
    render(<Harness />)
    const user = userEvent.setup()
    await user.click(screen.getByTestId('settings-category-editor'))
    const section = screen.getByTestId('settings-section-editor')
    // The delay is always there, quieter while the mode is another one.
    expect(within(section).getByTestId('setting-autoSaveDelayMs')).toHaveAttribute('data-dimmed')
    await user.selectOptions(within(section).getByTestId('settings-autosave'), 'afterDelay')
    expect(within(section).getByTestId('setting-autoSaveDelayMs')).not.toHaveAttribute(
      'data-dimmed',
    )
    await user.click(screen.getByTestId('settings-category-general'))
    expect(screen.getByTestId('setting-autostart')).toBeVisible()
  })

  it('explains every mode of auto save, the chosen one under the list', async () => {
    render(<Harness />)
    const user = userEvent.setup()
    await user.click(screen.getByTestId('settings-category-editor'))
    const select = screen.getByTestId('settings-autosave')
    const text = () => screen.getByTestId('setting-option-description-autoSave').textContent
    for (const [mode, expected] of [
      ['off', 'Nichts wird von selbst gespeichert'],
      ['afterDelay', 'Eine Weile nicht getippt'],
      ['onFocusChange', 'andere Datei gewählt'],
      ['onWindowChange', 'nur, wenn das Fenster'],
    ] as const) {
      await user.selectOptions(select, mode)
      expect(text()?.toLowerCase()).toContain(expected.toLowerCase())
    }
  })

  it('finds auto save by its English name and by the VS Code setting', async () => {
    render(<Harness />)
    const user = userEvent.setup()
    await user.type(screen.getByTestId('settings-search'), 'auto save')
    expect(screen.getByTestId('setting-autoSave')).toBeVisible()
    expect(screen.getByTestId('setting-autoSaveWhenNoErrors')).toBeVisible()
  })

  it('has every component an entry names', () => {
    for (const def of settingDefs as readonly SettingDef[])
      for (const name of [def.component, def.extra].filter((n): n is string => Boolean(n)))
        expect(Object.keys(customComponents), `${def.key}: ${name}`).toContain(name)
  })

  it('does not show hidden settings', () => {
    render(<Harness />)
    expect(screen.queryByTestId('setting-explorerWidth')).toBeNull()
  })
})
