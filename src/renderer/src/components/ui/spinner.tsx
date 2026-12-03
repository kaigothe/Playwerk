import { Loader2 } from 'lucide-react'
import { cn } from '@renderer/lib/utils'

/**
 * Shown while something runs in the background: a turning icon with a text. Announced to
 * screen readers as a status; the animation stops for people who asked for reduced motion.
 */
export function Busy({
  label,
  className,
  testId,
}: {
  label: string
  className?: string
  testId?: string
}) {
  return (
    <span
      role="status"
      className={cn('flex items-center gap-2 text-sm', className)}
      data-testid={testId}
    >
      <Loader2
        className="size-4 shrink-0 animate-spin text-primary motion-reduce:animate-none"
        aria-hidden
      />
      {label}
    </span>
  )
}
