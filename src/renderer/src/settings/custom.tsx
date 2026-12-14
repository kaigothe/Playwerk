import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ALERT_LIMIT_MAX,
  ALERT_LIMIT_MIN,
  DEFAULT_ALERT_LIMITS,
  type AlertLimit,
  type Metric,
} from '@shared/monitor'
import type { SettingDef } from '@shared/settings/registry'
import { EnvironmentView } from '@renderer/components/environment-view'
import { ModelProgress } from '@renderer/components/ai/model-status'
import { Button } from '@renderer/components/ui/button'
import { useEnvironmentContext } from '@renderer/hooks/use-environment-context'
import { errorMessageKey } from '@renderer/lib/ipc'
import { useAiStore } from '@renderer/stores/ai-store'
import { useSettingsStore } from '@renderer/stores/settings-store'

/** What a component of an entry gets: the entry and the id its title points at. */
export interface CustomProps {
  def: SettingDef
  id: string
}

export function MonitorLimits() {
  const { t } = useTranslation()
  const alerts = useSettingsStore((state) => state.settings?.monitorAlerts !== false)
  const limits = useSettingsStore((state) => state.settings?.monitorLimits ?? DEFAULT_ALERT_LIMITS)
  const update = useSettingsStore((state) => state.update)
  const change = (metric: Metric, patch: Partial<AlertLimit>) =>
    void update({ monitorLimits: { ...limits, [metric]: { ...limits[metric], ...patch } } })
  return (
    <fieldset className="flex flex-col gap-1.5" disabled={!alerts}>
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
  )
}

export function AnsiblePath({ id }: CustomProps) {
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
      <div className="flex gap-2">
        <input
          id={id}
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

export function EnvironmentPanel() {
  const { state, recheck, openInstall, openRepair } = useEnvironmentContext()
  return (
    <EnvironmentView
      state={state}
      recheck={recheck}
      onInstall={openInstall}
      onRepair={openRepair}
    />
  )
}

export function AiModel() {
  const { t } = useTranslation()
  const model = useAiStore((state) => state.model)
  const test = useAiStore((state) => state.test)
  const remove = useAiStore((state) => state.remove)
  const reveal = useAiStore((state) => state.reveal)
  const runTest = useAiStore((state) => state.runTest)
  const hasFiles = model !== undefined && model.state !== 'absent'
  return (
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
  )
}
