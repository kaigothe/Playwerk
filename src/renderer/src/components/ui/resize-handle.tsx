import { useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'

import { clampSize, RESIZE_KEY_STEP } from '@renderer/lib/clamp-size'

interface Props {
  /** The size now shown, in pixels. */
  value: number
  min: number
  max: number
  defaultValue: number
  /** The accessible name. */
  label: string
  /** Called with every new size while the user drags or presses a key. */
  onChange: (size: number) => void
  /** Called once with the final size when the drag ends, or after a key or a double click. */
  onCommit: (size: number) => void
  testId?: string
}

/**
 * A thin grip on the right edge of a panel: drag it, press the arrow keys, or double-click to
 * get the default size back. The parent must be `position: relative`.
 */
export function ResizeHandle({
  value,
  min,
  max,
  defaultValue,
  label,
  onChange,
  onCommit,
  testId,
}: Props) {
  const start = useRef<{ x: number; size: number; last: number } | undefined>(undefined)
  const [active, setActive] = useState(false)

  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (!start.current) return
    const size = clampSize(start.current.size + event.clientX - start.current.x, min, max)
    start.current.last = size
    onChange(size)
  }

  const finish = (event: PointerEvent<HTMLDivElement>) => {
    if (!start.current) return
    const { last } = start.current
    start.current = undefined
    setActive(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
    onCommit(last)
  }

  const setTo = (size: number) => {
    const next = clampSize(size, min, max)
    onChange(next)
    onCommit(next)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') setTo(value - RESIZE_KEY_STEP)
    else if (event.key === 'ArrowRight') setTo(value + RESIZE_KEY_STEP)
    else if (event.key === 'Home' || event.key === 'Enter') setTo(defaultValue)
    else return
    event.preventDefault()
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      data-testid={testId}
      data-active={active || undefined}
      className="group absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none outline-none select-none"
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        start.current = { x: event.clientX, size: value, last: value }
        setActive(true)
      }}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={finish}
      onDoubleClick={() => setTo(defaultValue)}
      onKeyDown={onKeyDown}
    >
      <div className="mx-auto h-full w-0.5 bg-transparent transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary group-data-[active]:bg-primary" />
    </div>
  )
}
