import {
  ALERT_LIMIT_MAX,
  ALERT_LIMIT_MIN,
  DEFAULT_ALERT_LIMITS,
  type AlertLimit,
  type Metric,
} from '@shared/monitor'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import i18n from '@renderer/i18n'
import {
  AUTO_SAVE_DELAY_MAX_MS,
  AUTO_SAVE_DELAY_MIN_MS,
  autoSaveModes,
  languages,
  themes,
  type Language,
  type Theme,
  type UserSettings,
} from '@shared/project'
import { useEnvironmentContext } from '@renderer/hooks/use-environment-context'
import { EnvironmentView } from '@renderer/components/environment-view'
import { Button } from '@renderer/components/ui/button'
import { errorMessageKey } from '@renderer/lib/ipc'
import { cn } from '@renderer/lib/utils'
import { ModelProgress } from '@renderer/components/ai/model-status'
import { useAiStore } from '@renderer/stores/ai-store'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { useThemeStore } from '@renderer/stores/theme-store'

function Choice<T extends string>({
  label,
  value,
  options,
  optionLabel,
  onChange,
}: {
  label: string
  value: T
  options: readonly T[]
  optionLabel: (option: T) => string
  onChange: (option: T) => void
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-2">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={option === value}
          onClick={() => onChange(option)}
          className={cn(
            'rounded-md border px-3 py-1.5 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
            option === value
              ? 'border-primary bg-accent'
              : 'text-muted-foreground hover:bg-accent/50',
          )}
        >
          {optionLabel(option)}
        </button>
      ))}
    </div>
  )
}

function EditorSettings() {
  const { t } = useTranslation()
  const on = useSettingsStore((state) => state.settings?.trimTrailingWhitespace !== false)
  const renderBlocks = useSettingsStore((state) => state.settings?.renderDocBlocks !== false)
  const autoSave = useSettingsStore((state) => state.settings?.autoSave ?? 'off')
  const delay = useSettingsStore((state) => state.settings?.autoSaveDelayMs ?? 1000)
  const update = useSettingsStore((state) => state.update)
  return (
    <div className="flex flex-col gap-2">
      <h2 className="font-display text-base">{t('settings.editor')}</h2>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={on}
          onChange={(event) => void update({ trimTrailingWhitespace: event.target.checked })}
          className="mt-1"
          data-testid="settings-trim"
        />
        <span>
          {t('settings.trimTrailing')}
          <span className="block text-xs text-muted-foreground">
            {t('settings.trimTrailingHint')}
          </span>
        </span>
      </label>
      <div className="flex flex-col gap-1 text-sm">
        <label className="flex items-center gap-2">
          <span>{t('settings.autoSave')}</span>
          <select
            value={autoSave}
            onChange={(event) =>
              void update({ autoSave: event.target.value as UserSettings['autoSave'] })
            }
            className="h-8 rounded-md border bg-background px-2"
            data-testid="settings-autosave"
          >
            {autoSaveModes.map((mode) => (
              <option key={mode} value={mode}>
                {t(`settings.autoSaveMode.${mode}`)}
              </option>
            ))}
          </select>
        </label>
        {autoSave === 'afterDelay' && (
          <label className="flex items-center gap-2">
            <input
              type="number"
              min={AUTO_SAVE_DELAY_MIN_MS}
              max={AUTO_SAVE_DELAY_MAX_MS}
              step={100}
              value={delay}
              onChange={(event) => {
                const value = Number(event.target.value)
                if (
                  Number.isInteger(value) &&
                  value >= AUTO_SAVE_DELAY_MIN_MS &&
                  value <= AUTO_SAVE_DELAY_MAX_MS
                )
                  void update({ autoSaveDelayMs: value })
              }}
              className="h-8 w-24 rounded-md border bg-background px-2"
              data-testid="settings-autosave-delay"
            />
            <span>{t('settings.autoSaveDelay')}</span>
          </label>
        )}
        <span className="text-xs text-muted-foreground">{t('settings.autoSaveHint')}</span>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={renderBlocks}
          onChange={(event) => void update({ renderDocBlocks: event.target.checked })}
          className="mt-1"
          data-testid="settings-render-docs"
        />
        <span>
          {t('settings.renderDocs')}
          <span className="block text-xs text-muted-foreground">
            {t('settings.renderDocsHint')}
          </span>
        </span>
      </label>
    </div>
  )
}

function BackgroundSettings() {
  const { t } = useTranslation()
  const tray = useSettingsStore((state) => state.settings?.runInTray !== false)
  const autostart = useSettingsStore((state) => state.settings?.autostart === true)
  const update = useSettingsStore((state) => state.update)
  return (
    <div className="flex flex-col gap-2">
      <h2 className="font-display text-base">{t('settings.background')}</h2>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={tray}
          onChange={(event) => void update({ runInTray: event.target.checked })}
          className="mt-1"
          data-testid="settings-tray"
        />
        <span>
          {t('settings.tray')}
          <span className="block text-xs text-muted-foreground">{t('settings.trayHint')}</span>
        </span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={autostart && tray}
          disabled={!tray}
          onChange={(event) => void update({ autostart: event.target.checked })}
          className="mt-1"
          data-testid="settings-autostart"
        />
        <span>
          {t('settings.autostart')}
          <span className="block text-xs text-muted-foreground">{t('settings.autostartHint')}</span>
        </span>
      </label>
    </div>
  )
}

function TerminalSettings() {
  const { t } = useTranslation()
  const days = useSettingsStore((state) => state.settings?.recordingRetentionDays ?? 90)
  const update = useSettingsStore((state) => state.update)
  return (
    <div className="flex flex-col gap-2">
      <h2 className="font-display text-base">{t('settings.terminal')}</h2>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="number"
          min={1}
          max={3650}
          value={days}
          onChange={(event) => {
            const value = Number(event.target.value)
            if (Number.isInteger(value) && value >= 1 && value <= 3650)
              void update({ recordingRetentionDays: value })
          }}
          className="h-8 w-20 rounded-md border bg-background px-2"
          data-testid="settings-retention"
        />
        <span>
          {t('settings.retention')}
          <span className="block text-xs text-muted-foreground">{t('settings.retentionHint')}</span>
        </span>
      </label>
    </div>
  )
}

function HistorySettings() {
  const { t } = useTranslation()
  const days = useSettingsStore((state) => state.settings?.runHistoryDays ?? 90)
  const update = useSettingsStore((state) => state.update)
  return (
    <div className="flex flex-col gap-2">
      <h2 className="font-display text-base">{t('settings.history')}</h2>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="number"
          min={1}
          max={3650}
          value={days}
          onChange={(event) => {
            const value = Number(event.target.value)
            if (Number.isInteger(value) && value >= 1 && value <= 3650)
              void update({ runHistoryDays: value })
          }}
          className="h-8 w-20 rounded-md border bg-background px-2"
          data-testid="settings-history-days"
        />
        <span>
          {t('settings.historyDays')}
          <span className="block text-xs text-muted-foreground">{t('settings.historyHint')}</span>
        </span>
      </label>
    </div>
  )
}

function LearnSettings() {
  const { t } = useTranslation()
  const enabled = useSettingsStore((state) => state.settings?.learnMode === true)
  const update = useSettingsStore((state) => state.update)
  return (
    <div className="flex flex-col gap-2">
      <h2 className="font-display text-base">{t('learn.title')}</h2>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => void update({ learnMode: event.target.checked })}
          className="mt-1"
          data-testid="settings-learn-mode"
        />
        <span>
          {t('learn.setting')}
          <span className="block text-xs text-muted-foreground">{t('learn.settingHint')}</span>
        </span>
      </label>
    </div>
  )
}

function GitSettings() {
  const { t } = useTranslation()
  const enabled = useSettingsStore((state) => state.settings?.gitAutoFetch !== false)
  const update = useSettingsStore((state) => state.update)
  return (
    <div className="flex flex-col gap-2">
      <h2 className="font-display text-base">{t('settings.git')}</h2>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => void update({ gitAutoFetch: event.target.checked })}
          className="mt-1"
          data-testid="settings-git-auto-fetch"
        />
        <span>
          {t('settings.gitAutoFetch')}
          <span className="block text-xs text-muted-foreground">
            {t('settings.gitAutoFetchHint')}
          </span>
        </span>
      </label>
    </div>
  )
}

function AiSettings() {
  const { t } = useTranslation()
  const enabled = useSettingsStore((state) => state.settings?.aiSearch !== false)
  const update = useSettingsStore((state) => state.update)
  const model = useAiStore((state) => state.model)
  const test = useAiStore((state) => state.test)
  const remove = useAiStore((state) => state.remove)
  const reveal = useAiStore((state) => state.reveal)
  const runTest = useAiStore((state) => state.runTest)
  const hasFiles = model !== undefined && model.state !== 'absent'
  return (
    <div className="flex flex-col gap-2">
      <h2 className="font-display text-base">{t('settings.ai')}</h2>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => void update({ aiSearch: event.target.checked })}
          className="mt-1"
          data-testid="settings-ai-search"
        />
        <span>
          {t('settings.aiSearch')}
          <span className="block text-xs text-muted-foreground">{t('settings.aiSearchHint')}</span>
        </span>
      </label>
      <div className="flex flex-col gap-2 pl-6">
        <ModelProgress />
        {model && (
          <p className="text-xs text-muted-foreground" data-testid="ai-location">
            {t('settings.aiLocation')}: <span className="font-mono break-all">{model.dir}</span>
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => void reveal()} data-testid="ai-reveal">
            {t('settings.aiReveal')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={model?.state !== 'ready'}
            onClick={() => void runTest()}
            data-testid="ai-test"
          >
            {t('settings.aiTest')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!hasFiles}
            onClick={() => {
              if (window.confirm(t('settings.aiDeleteConfirm'))) void remove()
            }}
            data-testid="ai-delete"
          >
            {t('settings.aiDelete')}
          </Button>
        </div>
        {test === 'running' && (
          <p className="text-xs text-muted-foreground">{t('settings.aiTesting')}</p>
        )}
        {test && test !== 'running' && (
          <p
            className={
              test.status === 'ok' ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'
            }
            role="status"
            data-testid="ai-test-result"
          >
            {test.status === 'ok'
              ? t('settings.aiTestOk', { dimension: test.dimension, ms: test.ms })
              : test.status === 'no-model'
                ? t('settings.aiTestNoModel')
                : t('settings.aiTestFailed')}
          </p>
        )}
      </div>
    </div>
  )
}

function MonitorSettings() {
  const { t } = useTranslation()
  const alerts = useSettingsStore((state) => state.settings?.monitorAlerts !== false)
  const limits = useSettingsStore((state) => state.settings?.monitorLimits ?? DEFAULT_ALERT_LIMITS)
  const update = useSettingsStore((state) => state.update)
  const change = (metric: Metric, patch: Partial<AlertLimit>) =>
    void update({ monitorLimits: { ...limits, [metric]: { ...limits[metric], ...patch } } })
  return (
    <div className="flex flex-col gap-2">
      <h2 className="font-display text-base">{t('settings.monitor')}</h2>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={alerts}
          onChange={(event) => void update({ monitorAlerts: event.target.checked })}
          className="mt-1"
          data-testid="settings-monitor-alerts"
        />
        <span>
          {t('settings.monitorAlerts')}
          <span className="block text-xs text-muted-foreground">
            {t('settings.monitorAlertsHint')}
          </span>
        </span>
      </label>
      <fieldset className="flex flex-col gap-1.5 pl-6" disabled={!alerts}>
        <legend className="sr-only">{t('settings.monitorLimits')}</legend>
        {(['disk', 'mem', 'cpu'] as const).map((metric) => (
          <div
            key={metric}
            className="flex items-center gap-2 text-sm"
            data-testid={`limit-${metric}`}
          >
            <label className="flex w-56 items-center gap-2">
              <input
                type="checkbox"
                checked={limits[metric].enabled}
                onChange={(event) => change(metric, { enabled: event.target.checked })}
                data-testid={`limit-${metric}-on`}
              />
              {t(`settings.limit.${metric}`)}
            </label>
            <input
              type="number"
              min={ALERT_LIMIT_MIN}
              max={ALERT_LIMIT_MAX}
              value={limits[metric].percent}
              disabled={!limits[metric].enabled}
              onChange={(event) => {
                const value = Number(event.target.value)
                if (Number.isInteger(value) && value >= ALERT_LIMIT_MIN && value <= ALERT_LIMIT_MAX)
                  change(metric, { percent: value })
              }}
              aria-label={t('settings.limitPercent', { name: t(`settings.limit.${metric}`) })}
              className="h-8 w-20 rounded-md border bg-background px-2"
              data-testid={`limit-${metric}-percent`}
            />
            <span className="text-muted-foreground">%</span>
            {metric === 'cpu' && (
              <span className="text-xs text-muted-foreground">{t('settings.limitCpuHint')}</span>
            )}
          </div>
        ))}
      </fieldset>
    </div>
  )
}

function AnsiblePath() {
  const { t } = useTranslation()
  const saved = useSettingsStore((state) => state.settings?.ansibleBinDir)
  const error = useSettingsStore((state) => state.error)
  const update = useSettingsStore((state) => state.update)
  const clearError = useSettingsStore((state) => state.clearError)
  const { recheck } = useEnvironmentContext()
  // The text field starts from the saved value; edits stay local until saved.
  const [draft, setDraft] = useState<string>()
  const value = draft ?? saved ?? ''

  const save = async (next: string | null) => {
    if (await update({ ansibleBinDir: next })) {
      setDraft(undefined)
      recheck()
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="ansible-path" className="text-sm">
        {t('settings.ansiblePath')}
      </label>
      <p className="text-xs text-muted-foreground">{t('settings.ansiblePathHint')}</p>
      <div className="flex gap-2">
        <input
          id="ansible-path"
          value={value}
          onChange={(event) => {
            setDraft(event.target.value)
            clearError()
          }}
          placeholder="/Users/…/venv/bin"
          spellCheck={false}
          className="h-9 min-w-0 flex-1 rounded-md border bg-background px-3 font-mono text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        />
        <Button onClick={() => void save(value.trim() === '' ? null : value.trim())}>
          {t('settings.save')}
        </Button>
        {saved && (
          <Button variant="outline" onClick={() => void save(null)}>
            {t('settings.reset')}
          </Button>
        )}
      </div>
      {error && (
        <p className="text-sm text-destructive" role="alert" data-testid="settings-error">
          {t(errorMessageKey(error))}
        </p>
      )}
    </div>
  )
}

export function SettingsView() {
  const { t } = useTranslation()
  const theme = useThemeStore((state) => state.theme)
  const setTheme = useThemeStore((state) => state.setTheme)
  const language = useSettingsStore((state) => state.settings?.language ?? 'de')
  const update = useSettingsStore((state) => state.update)
  const { state, recheck, openInstall, openRepair } = useEnvironmentContext()

  const changeTheme = (next: Theme) => {
    setTheme(next)
    void update({ theme: next })
  }
  const changeLanguage = (next: Language) => {
    void i18n.changeLanguage(next)
    void update({ language: next })
  }

  return (
    <section className="mx-auto flex h-full max-w-2xl flex-col gap-8 overflow-auto p-8">
      <h1 className="font-display text-2xl">{t('nav.settings')}</h1>

      <div className="flex flex-col gap-2">
        <h2 className="font-display text-base">{t('settings.appearance')}</h2>
        <Choice
          label={t('settings.appearance')}
          value={theme}
          options={themes}
          optionLabel={(option) => t(`theme.${option}`)}
          onChange={changeTheme}
        />
      </div>

      <div className="flex flex-col gap-2">
        <h2 className="font-display text-base">{t('settings.language')}</h2>
        <Choice
          label={t('settings.language')}
          value={language}
          options={languages}
          optionLabel={(option) => t(`settings.languages.${option}`)}
          onChange={changeLanguage}
        />
      </div>

      <EditorSettings />
      <BackgroundSettings />
      <TerminalSettings />
      <HistorySettings />
      <MonitorSettings />
      <GitSettings />
      <LearnSettings />
      <AiSettings />

      <AnsiblePath />

      <EnvironmentView
        state={state}
        recheck={recheck}
        onInstall={openInstall}
        onRepair={openRepair}
      />
    </section>
  )
}
