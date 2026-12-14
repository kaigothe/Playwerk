import { useState } from 'react'
import { useText } from './text'
import type { SettingDef } from '@shared/settings/registry'
import { cn } from '@renderer/lib/utils'

type ControlDef = Extract<SettingDef, { type: 'boolean' | 'enum' | 'number' | 'text' | 'path' }>

interface ControlProps {
  def: ControlDef
  /** The id the title points at, so that a click on the title reaches the control. */
  id: string
  value: unknown
  onChange: (value: unknown) => void
}

export function RadioChoice({
  label,
  value,
  options,
  optionLabel,
  onChange,
  testId,
}: {
  label: string
  value: string
  options: readonly string[]
  optionLabel: (option: string) => string
  onChange: (option: string) => void
  testId?: string | undefined
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2" data-testid={testId}>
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

function NumberControl({ def, id, value, onChange }: ControlProps & { def: { type: 'number' } }) {
  const t = useText()
  // What is typed stays on screen until the field is left, even while it is not a valid number yet.
  const [draft, setDraft] = useState<string>()
  return (
    <div className="flex items-center gap-2 text-sm">
      <input
        id={id}
        type="number"
        min={def.min}
        max={def.max}
        step={def.step ?? 1}
        value={draft ?? String(value)}
        onChange={(event) => {
          setDraft(event.target.value)
          const number = Number(event.target.value)
          if (
            event.target.value !== '' &&
            Number.isInteger(number) &&
            number >= def.min &&
            number <= def.max
          )
            onChange(number)
        }}
        onBlur={() => setDraft(undefined)}
        className="h-8 w-24 rounded-md border bg-background px-2"
        data-testid={def.testId}
      />
      {def.unitKey && <span className="text-muted-foreground">{t(def.unitKey)}</span>}
    </div>
  )
}

/** The standard control of a setting, chosen by its type. */
export function SettingControl(props: ControlProps) {
  const t = useText()
  const { def, id, value, onChange } = props
  switch (def.type) {
    case 'boolean':
      return (
        <input
          id={id}
          type="checkbox"
          checked={value === true}
          onChange={(event) => onChange(event.target.checked)}
          className="mt-1"
          data-testid={def.testId}
        />
      )
    case 'enum': {
      const label = (option: string) => t(`${def.optionKeyPrefix}.${option}`)
      const asSelect =
        def.control === 'select' || (def.control !== 'radio' && def.options.length > 4)
      return asSelect ? (
        <select
          id={id}
          value={String(value)}
          onChange={(event) => onChange(event.target.value)}
          className="h-8 rounded-md border bg-background px-2 text-sm"
          data-testid={def.testId}
        >
          {def.options.map((option) => (
            <option key={option} value={option}>
              {label(option)}
            </option>
          ))}
        </select>
      ) : (
        <RadioChoice
          label={t(def.titleKey)}
          value={String(value)}
          options={def.options}
          optionLabel={label}
          onChange={onChange}
          testId={def.testId}
        />
      )
    }
    case 'number':
      return <NumberControl {...props} def={def} />
    case 'text':
    case 'path':
      return (
        <input
          id={id}
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => onChange(event.target.value === '' ? null : event.target.value)}
          spellCheck={false}
          className="h-8 w-full max-w-md rounded-md border bg-background px-2 text-sm"
          data-testid={def.testId}
        />
      )
  }
}
