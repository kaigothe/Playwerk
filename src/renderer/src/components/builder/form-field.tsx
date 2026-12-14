import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { FieldProblem, FormField } from '@shared/blocks/form'
import { cn } from '@renderer/lib/utils'

export const inputClass =
  'rounded-md border bg-background px-2 py-1 text-sm outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60'

/** What the YAML has for a field, and how to change it. */
interface FieldProps {
  field: FormField
  /** The value in the YAML as the text of the field; `undefined`: the key is not there. */
  value: string | undefined
  /** Which key of the YAML (the name, or an alias in use). */
  keyName: string
  commit: (field: FormField, keyName: string, raw: string, present: boolean) => void
  problem: FieldProblem | undefined
  idPrefix: string
  /** The field cannot be changed now (it depends on another one). */
  disabled?: boolean
  /** Something shown below the field (a count, a link …). */
  extra?: ReactNode
  /** Values the text field offers while typing (a list in the browser). */
  suggestions?: readonly string[]
}

export function Field({
  field,
  value,
  keyName,
  commit,
  problem,
  idPrefix,
  disabled = false,
  extra,
  suggestions,
}: FieldProps) {
  const { t } = useTranslation()
  const id = `${idPrefix}-${field.name}`
  const present = value !== undefined
  const text = value ?? ''
  const send = (raw: string) => {
    if (raw !== text) commit(field, keyName, raw, present)
  }
  let input: ReactNode
  if (field.kind === 'bool') {
    input = (
      <select
        id={id}
        disabled={disabled}
        className={inputClass}
        value={text === 'true' || text === 'false' ? text : text === '' ? '' : '__jinja'}
        onChange={(event) => send(event.target.value)}
        data-testid={`field-${field.name}`}
      >
        <option value="">
          {field.default ? t('builder.default', { value: field.default }) : '–'}
        </option>
        <option value="true">{t('builder.yes')}</option>
        <option value="false">{t('builder.no')}</option>
        {text !== '' && text !== 'true' && text !== 'false' && (
          <option value="__jinja">{text}</option>
        )}
      </select>
    )
  } else if (field.kind === 'choice' && field.free) {
    input = (
      <>
        <input
          key={text}
          id={id}
          type="text"
          list={`${id}-options`}
          disabled={disabled}
          defaultValue={text}
          placeholder={field.default ? t('builder.default', { value: field.default }) : ''}
          onBlur={(event) => send(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
          }}
          className={inputClass}
          data-testid={`field-${field.name}`}
        />
        <datalist id={`${id}-options`}>
          {field.choices.map((choice) => (
            <option key={choice} value={choice} />
          ))}
        </datalist>
      </>
    )
  } else if (field.kind === 'choice') {
    input = (
      <select
        id={id}
        disabled={disabled}
        className={inputClass}
        value={text}
        onChange={(event) => send(event.target.value)}
        data-testid={`field-${field.name}`}
      >
        <option value="">
          {field.default ? t('builder.default', { value: field.default }) : '–'}
        </option>
        {field.choices.map((choice) => (
          <option key={choice} value={choice}>
            {choice}
          </option>
        ))}
        {text !== '' && !field.choices.includes(text) && <option value={text}>{text}</option>}
      </select>
    )
  } else if (field.kind === 'list' || field.kind === 'dict') {
    input = (
      <textarea
        // A new value from the text (after a change elsewhere) replaces what stands here.
        key={text}
        id={id}
        disabled={disabled}
        rows={Math.min(6, Math.max(2, text.split('\n').length))}
        defaultValue={text}
        placeholder={
          field.kind === 'list' ? t('builder.listPlaceholder') : t('builder.dictPlaceholder')
        }
        onBlur={(event) => send(event.target.value)}
        className={cn(inputClass, 'font-mono')}
        data-testid={`field-${field.name}`}
      />
    )
  } else {
    input = (
      <input
        key={text}
        id={id}
        disabled={disabled}
        type="text"
        {...(suggestions && { list: `${id}-options` })}
        defaultValue={text}
        placeholder={field.default ? t('builder.default', { value: field.default }) : ''}
        onBlur={(event) => send(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
        }}
        className={cn(inputClass, field.kind === 'path' && 'font-mono')}
        data-testid={`field-${field.name}`}
      />
    )
  }
  return (
    <div className="flex flex-col gap-0.5" data-testid="form-field" data-field={field.name}>
      <label htmlFor={id} className="text-xs font-medium">
        {field.name}
        {field.required && (
          <span
            className="ml-1 text-destructive"
            title={t('builder.required')}
            aria-label={t('builder.required')}
          >
            *
          </span>
        )}
      </label>
      {input}
      {suggestions && (
        <datalist id={`${id}-options`} data-testid={`suggestions-${field.name}`}>
          {suggestions.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      )}
      {extra}
      {problem ? (
        <p role="alert" className="text-xs text-destructive" data-testid="field-problem">
          {t(`builder.problem.${problem}`)}
        </p>
      ) : (
        field.hint && <p className="text-xs text-muted-foreground">{field.hint}</p>
      )}
    </div>
  )
}
