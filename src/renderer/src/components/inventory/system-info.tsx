import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshCw } from 'lucide-react'
import type { LiveFactsResult } from '@shared/live'
import {
  formatUptime,
  staticFacts,
  type SystemSample,
  type SystemSampleReply,
} from '@shared/system-info'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { METRICS, type Series } from '@shared/monitor'
import { cn } from '@renderer/lib/utils'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { LoadChart } from './load-chart'

const gb = (kb: number) => `${(kb / 1024 / 1024).toFixed(1)} GB`

function Meter({ value, label }: { value: number; label: string }) {
  const percent = Math.min(100, Math.max(0, Math.round(value)))
  return (
    <div className="flex items-center gap-2" role="img" aria-label={`${label} ${percent}%`}>
      <progress
        value={percent}
        max={100}
        className={cn('h-2 w-32', percent >= 90 && 'accent-destructive')}
      />
      <span className="w-10 text-right tabular-nums">{percent}%</span>
    </div>
  )
}

function Current({ sample }: { sample: SystemSample }) {
  const { t } = useTranslation()
  const up = formatUptime(sample.uptimeSeconds)
  const used = sample.memory.totalKb - sample.memory.availableKb
  const swapUsed = sample.memory.swapTotalKb - sample.memory.swapFreeKb
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm" data-testid="system-current">
      <dt className="text-muted-foreground">{t('system.load')}</dt>
      <dd data-testid="system-load">
        {sample.load.map((n) => n.toFixed(2)).join(' · ')}{' '}
        <span className="text-xs text-muted-foreground">
          {t('system.loadHint', { cpus: sample.cpus })}
        </span>
      </dd>
      <dt className="text-muted-foreground">{t('system.memory')}</dt>
      <dd className="flex items-center gap-2">
        <Meter value={(used / sample.memory.totalKb) * 100} label={t('system.memory')} />
        <span className="text-xs text-muted-foreground">
          {gb(used)} / {gb(sample.memory.totalKb)}
        </span>
      </dd>
      {sample.memory.swapTotalKb > 0 && (
        <>
          <dt className="text-muted-foreground">{t('system.swap')}</dt>
          <dd className="flex items-center gap-2">
            <Meter value={(swapUsed / sample.memory.swapTotalKb) * 100} label={t('system.swap')} />
            <span className="text-xs text-muted-foreground">
              {gb(swapUsed)} / {gb(sample.memory.swapTotalKb)}
            </span>
          </dd>
        </>
      )}
      <dt className="text-muted-foreground">{t('system.uptime')}</dt>
      <dd data-testid="system-uptime">
        {t('system.uptimeValue', { days: up.days, hours: up.hours, minutes: up.minutes })}
      </dd>
      <dt className="text-muted-foreground">{t('system.disks')}</dt>
      <dd className="flex flex-col gap-1" data-testid="system-disks">
        {sample.disks.length === 0 && <span className="text-muted-foreground">–</span>}
        {sample.disks.map((disk) => (
          <div key={`${disk.filesystem}:${disk.mount}`} className="flex items-center gap-2">
            <Meter value={disk.usedPercent} label={disk.mount} />
            <span className="font-mono text-xs">{disk.mount}</span>
            <span className="text-xs text-muted-foreground">
              {gb(disk.usedKb)} / {gb(disk.sizeKb)}
            </span>
          </div>
        ))}
      </dd>
    </dl>
  )
}

function Facts({ facts }: { facts: Record<string, unknown> }) {
  const { t } = useTranslation()
  const info = staticFacts(facts)
  const rows: [string, string][] = [
    [t('system.os'), info.system],
    [t('system.kernel'), [info.kernel, info.architecture].filter(Boolean).join(' · ')],
    [
      t('system.cpu'),
      [info.processor, info.cpus !== undefined ? t('system.cores', { count: info.cpus }) : '']
        .filter(Boolean)
        .join(' · '),
    ],
    [t('system.ram'), info.memoryMb !== undefined ? `${(info.memoryMb / 1024).toFixed(1)} GB` : ''],
    [t('system.network'), info.addresses.join(', ')],
  ]
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm" data-testid="system-facts">
      {rows
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  )
}

/** Measure this server every 5 minutes, and its history of the last 24 hours. */
function History({ host }: { host: string }) {
  const { t } = useTranslation()
  const project = useProjectStore((state) => state.project)
  const setProject = useProjectStore((state) => state.setProject)
  const monitored =
    project?.config?.status === 'ok' ? (project.config.config.monitoredHosts ?? []) : []
  const saved = monitored.includes(host)
  // The box answers at once; the file is written a moment later.
  const [choice, setChoice] = useState<boolean>()
  const on = choice ?? saved
  const [series, setSeries] = useState<Series>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const read = () => {
    void window.playwerk.monitor.series({ host }).then((reply) => {
      if (reply.ok) setSeries(reply.value)
    })
  }
  // The history is read when the server is shown (and after a measurement).
  useEffect(read, [host])

  const toggle = async (next: boolean) => {
    setFailed(false)
    setChoice(next)
    const hosts = next ? [...monitored, host] : monitored.filter((name) => name !== host)
    const result = await window.playwerk.project.saveMonitoredHosts({ hosts })
    if (result.ok) setProject(result.value)
    else setFailed(true)
    setChoice(undefined)
  }

  const measure = async () => {
    setBusy(true)
    await window.playwerk.monitor.measureNow()
    setBusy(false)
    read()
  }

  const hasData = (series?.points.length ?? 0) > 0
  return (
    <div className="mt-3 flex flex-col gap-2" data-testid="monitor">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={on}
            onChange={(event) => void toggle(event.target.checked)}
            data-testid="monitor-toggle"
          />
          {t('monitor.measure')}
        </label>
        {on && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void measure()}
            data-testid="monitor-now"
          >
            {t('monitor.now')}
          </Button>
        )}
      </div>
      {failed && <p className="text-xs text-destructive">{t('monitor.saveFailed')}</p>}
      {on && <p className="text-xs text-muted-foreground">{t('monitor.hint')}</p>}
      {on && !hasData && (
        <p className="text-xs text-muted-foreground" data-testid="monitor-empty">
          {t('monitor.empty')}
        </p>
      )}
      {hasData && series && (
        <div className="flex flex-col gap-2" data-testid="monitor-charts">
          {METRICS.map((metric) => (
            <LoadChart key={metric} series={series} metric={metric} />
          ))}
        </div>
      )}
    </div>
  )
}

/** What a server is: the facts that stay the same, and its load, memory and disks right now. */
export function SystemInfo({ host }: { host: string }) {
  const { t } = useTranslation()
  const source = useInventoryStore((state) => state.source)
  const [state, setState] = useState<{
    host: string
    facts?: LiveFactsResult
    sample?: SystemSampleReply
    busy: boolean
  }>()
  const current = state?.host === host ? state : undefined

  const load = (refreshFacts: boolean) => {
    const args = { host, ...(source && { source }) }
    setState((previous) => ({
      host,
      busy: true,
      ...(previous?.host === host && previous.facts && { facts: previous.facts }),
      ...(previous?.host === host && previous.sample && { sample: previous.sample }),
    }))
    // Each part shows when it arrives: the sample takes a moment, the facts (Ansible) much longer.
    const patch = (change: object) =>
      setState((previous) => (previous?.host === host ? { ...previous, ...change } : previous))
    let pending = 2
    const done = () => {
      if (--pending === 0) patch({ busy: false })
    }
    void window.playwerk.system.sample(args).then((reply) => {
      if (reply.ok) patch({ sample: reply.value })
      done()
    })
    void window.playwerk.live.facts({ ...args, refresh: refreshFacts }).then((reply) => {
      if (reply.ok) patch({ facts: reply.value })
      done()
    })
  }

  const sample = current?.sample
  return (
    <section data-testid="system-info">
      <div className="mb-1 flex items-center gap-2">
        <h3 className="mr-auto text-sm font-medium">{t('system.title')}</h3>
        <Button
          size="sm"
          variant="outline"
          disabled={current?.busy}
          onClick={() => load(current?.facts?.status === 'ok')}
          data-testid="system-load-button"
        >
          <RefreshCw aria-hidden />
          {current ? t('system.refresh') : t('system.loadButton')}
        </Button>
      </div>
      {current?.busy && <Busy label={t('system.loading')} />}
      {!current && <p className="text-xs text-muted-foreground">{t('system.hint')}</p>}
      {current?.facts?.status === 'ok' && (
        <>
          <Facts facts={current.facts.facts} />
          <p className="mt-1 text-xs text-muted-foreground">
            {t('system.factsFrom', {
              time: new Date(current.facts.collectedAt).toLocaleString(),
            })}
          </p>
        </>
      )}
      {current?.facts && current.facts.status !== 'ok' && (
        <p className="text-xs text-muted-foreground" data-testid="system-facts-missing">
          {t('system.factsMissing')}
        </p>
      )}
      {sample?.status === 'ok' && <Current sample={sample.sample} />}
      {sample?.status === 'unsupported' && (
        <p className="text-sm text-muted-foreground" data-testid="system-unsupported">
          {t('system.unsupported', { system: sample.system })}
        </p>
      )}
      {sample?.status === 'unreadable' && (
        <p className="text-sm text-muted-foreground">{t('system.unreadable')}</p>
      )}
      <History host={host} />
      {sample?.status === 'error' && (
        <p className="text-sm text-destructive" data-testid="system-error">
          {sample.message}
        </p>
      )}
    </section>
  )
}
