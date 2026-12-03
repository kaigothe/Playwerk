import { useTranslation } from 'react-i18next'
import { Check, CircleAlert, CircleX, RefreshCw, Wrench } from 'lucide-react'
import {
  needsInstall,
  needsRepair,
  type ToolReport,
  type ToolState,
} from '@shared/bridge/environment'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import type { EnvironmentState } from '@renderer/hooks/use-environment'

const stateIcon: Record<ToolState, typeof Check> = {
  ok: Check,
  missing: CircleX,
  outdated: CircleAlert,
  broken: CircleAlert,
}

function ToolRow({ tool, minAnsibleCore }: { tool: ToolReport; minAnsibleCore: string }) {
  const { t } = useTranslation()
  const Icon = stateIcon[tool.state]
  const problem = tool.state === 'ok' ? undefined : tool.state

  return (
    <li className="flex items-start gap-3 py-2" data-testid={`tool-${tool.name}`}>
      <Icon
        className={
          problem !== undefined ? 'mt-0.5 size-4 text-destructive' : 'mt-0.5 size-4 text-primary'
        }
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-mono text-sm">{tool.name}</span>
          {tool.version && <span className="text-sm text-muted-foreground">{tool.version}</span>}
          <span className="sr-only">{t(`environment.state.${tool.state}`)}</span>
        </div>
        {tool.path && (
          <div className="truncate font-mono text-xs text-muted-foreground" title={tool.path}>
            {tool.path}
          </div>
        )}
        {problem !== undefined && (
          <p className="mt-1 text-sm">
            {t(`environment.problem.${problem}`, { min: minAnsibleCore })}{' '}
            {problem === 'missing' || problem === 'outdated'
              ? t(
                  `environment.install.${tool.name === 'git' ? 'git' : tool.name === 'ansible-lint' ? 'ansibleLint' : 'ansible'}`,
                )
              : null}
          </p>
        )}
        {tool.detail && (
          <p
            className="mt-1 font-mono text-xs break-words text-muted-foreground"
            data-testid={`detail-${tool.name}`}
          >
            {tool.detail}
          </p>
        )}
      </div>
    </li>
  )
}

/** The "Umgebung" view: which tools Playwerk found, their versions, and what is missing. */
export function EnvironmentView({
  state,
  recheck,
  onInstall,
  onRepair,
}: {
  state: EnvironmentState
  recheck: () => void
  /** Opens the install dialog; offered while required tools are missing. */
  onInstall: () => void
  /** Opens the dialog in repair mode; offered while a tool is broken or too old. */
  onRepair: () => void
}) {
  const { t } = useTranslation()

  return (
    <section className="w-full max-w-xl rounded-lg border p-4" aria-labelledby="env-heading">
      <div className="flex items-center justify-between gap-2">
        <h2 id="env-heading" className="font-display text-base">
          {t('environment.title')}
        </h2>
        <Button variant="ghost" size="sm" onClick={recheck} disabled={state.status === 'loading'}>
          <RefreshCw aria-hidden /> {t('environment.recheck')}
        </Button>
      </div>

      {state.status === 'loading' && (
        <Busy
          label={t('environment.loading')}
          className="py-2 text-muted-foreground"
          testId="environment-busy"
        />
      )}
      {state.status === 'error' && <p className="py-2 text-sm">{t('environment.error')}</p>}
      {state.status === 'ready' && (
        <>
          <p className="py-2 text-sm" data-testid="environment-summary">
            {state.report.ready
              ? t('environment.ready')
              : t('environment.notReady', { min: state.report.minAnsibleCore })}
          </p>
          <div className="flex flex-wrap gap-2 pb-2">
            {needsInstall(state.report) && (
              <Button size="sm" onClick={onInstall} data-testid="open-install">
                {t('environment.install.open')}
              </Button>
            )}
            {needsRepair(state.report) && (
              <Button size="sm" variant="outline" onClick={onRepair} data-testid="open-repair">
                <Wrench aria-hidden /> {t('environment.repair')}
              </Button>
            )}
          </div>
          <ul className="divide-y">
            {state.report.tools.map((tool) => (
              <ToolRow key={tool.name} tool={tool} minAnsibleCore={state.report.minAnsibleCore} />
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
