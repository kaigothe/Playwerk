import { useTranslation } from 'react-i18next'
import { ShieldAlert, TriangleAlert } from 'lucide-react'
import { environmentStyle, type HostEnvironment } from '@shared/environments'
import { cn } from '@renderer/lib/utils'

/** A coloured dot for a host's environment; a warning where two environments claim the host. */
export function EnvironmentDot({
  host,
  value,
}: {
  host: string
  value: HostEnvironment | undefined
}) {
  const { t } = useTranslation()
  if (!value) return null
  if (value.conflicts.length > 0) {
    return (
      <TriangleAlert
        className="size-3.5 text-amber-500"
        aria-label={t('environments.conflict', {
          names: value.conflicts.map((e) => e.name).join(', '),
        })}
        data-testid={`env-conflict-${host}`}
      />
    )
  }
  if (!value.environment) return null
  const { name, color, protection } = value.environment
  return (
    <span
      className={cn('inline-block size-2.5 shrink-0 rounded-full', environmentStyle[color].dot)}
      title={protection === 'high' ? t('environments.protected', { name }) : name}
      role="img"
      aria-label={name}
      data-testid={`env-dot-${host}`}
      data-environment={name}
      data-color={color}
    />
  )
}

/** The name of the environment with its colour, for headings. */
export function EnvironmentBadge({ value }: { value: HostEnvironment | undefined }) {
  const { t } = useTranslation()
  if (!value) return null
  if (value.conflicts.length > 0) {
    return (
      <span
        className="flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400"
        data-testid="env-badge-conflict"
      >
        <TriangleAlert className="size-3.5" aria-hidden />
        {t('environments.conflict', { names: value.conflicts.map((e) => e.name).join(', ') })}
      </span>
    )
  }
  if (!value.environment) return null
  const { name, color, protection } = value.environment
  return (
    <span
      className={cn('flex items-center gap-1 text-xs font-medium', environmentStyle[color].text)}
      data-testid="env-badge"
      data-environment={name}
    >
      {protection === 'high' ? (
        <ShieldAlert className="size-3.5" aria-hidden />
      ) : (
        <span className={cn('size-2 rounded-full', environmentStyle[color].dot)} aria-hidden />
      )}
      {name}
      {protection === 'high' && (
        <span className="font-normal text-muted-foreground">
          ({t('environments.protectionHigh')})
        </span>
      )}
    </span>
  )
}
