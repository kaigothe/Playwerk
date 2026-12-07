import { useTranslation } from 'react-i18next'
import { DEFAULT_ALERT_LIMITS, gaps, segments, type Metric, type Series } from '@shared/monitor'
import { cn } from '@renderer/lib/utils'
import { useSettingsStore } from '@renderer/stores/settings-store'

const W = 320
const H = 72
const PAD = { left: 30, right: 6, top: 6, bottom: 14 }

const colour: Record<Metric, string> = {
  cpu: 'text-blue-500',
  mem: 'text-purple-500',
  disk: 'text-amber-500',
}

/**
 * One metric over the last 24 hours as a line. A hole in the measurements (server not reachable,
 * app off) is drawn as a shaded band and breaks the line; nothing is drawn across it.
 */
export function LoadChart({ series, metric }: { series: Series; metric: Metric }) {
  const { t } = useTranslation()
  const limit = useSettingsStore(
    (state) => (state.settings?.monitorLimits ?? DEFAULT_ALERT_LIMITS)[metric],
  )
  const points = series.points.filter((p) => p[metric] !== undefined)
  const top = Math.max(100, ...points.map((p) => p[metric] ?? 0))
  const x = (at: number) =>
    PAD.left + ((at - series.from) / (series.to - series.from)) * (W - PAD.left - PAD.right)
  const y = (value: number) => PAD.top + (1 - value / top) * (H - PAD.top - PAD.bottom)
  const holes = gaps(points, series.from, series.to, series.intervalMs)
  const last = points.at(-1)?.[metric]

  return (
    <figure className="flex flex-col gap-0.5" data-testid={`chart-${metric}`}>
      <figcaption className="flex items-baseline gap-2 text-xs">
        <span className="font-medium">{t(`monitor.metric.${metric}`)}</span>
        {last !== undefined && (
          <span className="text-muted-foreground" data-testid={`chart-${metric}-last`}>
            {Math.round(last)}%
          </span>
        )}
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={cn('w-full max-w-md', colour[metric])}
        role="img"
        aria-label={t('monitor.chartLabel', { metric: t(`monitor.metric.${metric}`) })}
      >
        {holes.map((hole) => (
          <rect
            key={hole.from}
            x={x(hole.from)}
            y={PAD.top}
            width={Math.max(1, x(hole.to) - x(hole.from))}
            height={H - PAD.top - PAD.bottom}
            className="fill-muted-foreground/15"
            data-testid="chart-gap"
          />
        ))}
        {[0, 50, 100].map((value) => (
          <g key={value}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(value)}
              y2={y(value)}
              className="stroke-border"
              strokeWidth={0.5}
            />
            <text
              x={PAD.left - 4}
              y={y(value) + 3}
              textAnchor="end"
              className="fill-muted-foreground text-[8px]"
            >
              {value}
            </text>
          </g>
        ))}
        {limit.enabled && (
          <line
            x1={PAD.left}
            x2={W - PAD.right}
            y1={y(limit.percent)}
            y2={y(limit.percent)}
            className="stroke-destructive"
            strokeWidth={0.5}
            strokeDasharray="3 2"
          />
        )}
        {segments(points, series.intervalMs).map((run) =>
          run.length === 1 ? (
            <circle
              key={run[0]!.at}
              cx={x(run[0]!.at)}
              cy={y(run[0]![metric] ?? 0)}
              r={1.5}
              fill="currentColor"
            />
          ) : (
            <polyline
              key={run[0]!.at}
              points={run
                .map((p) => `${x(p.at).toFixed(1)},${y(p[metric] ?? 0).toFixed(1)}`)
                .join(' ')}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinejoin="round"
              data-testid="chart-line"
            />
          ),
        )}
        <text x={PAD.left} y={H - 3} className="fill-muted-foreground text-[8px]">
          {t('monitor.hoursAgo', { hours: 24 })}
        </text>
        <text
          x={W - PAD.right}
          y={H - 3}
          textAnchor="end"
          className="fill-muted-foreground text-[8px]"
        >
          {t('monitor.nowLabel')}
        </text>
      </svg>
    </figure>
  )
}
