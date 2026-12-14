import type { ReactNode } from 'react'
import { Button } from '@renderer/components/ui/button'

/** A small button with only an icon: the label is the accessible name and the tooltip. */
export function IconButton({
  label,
  onClick,
  disabled,
  testId,
  children,
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  testId?: string
  children: ReactNode
}) {
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className="size-6 shrink-0"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      data-testid={testId}
    >
      {children}
    </Button>
  )
}
