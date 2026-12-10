import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  displayValue,
  fieldsOf,
  keyFor,
  taskProblems,
  taskValues,
  TASK_FIELDS,
  validateInput,
  type FieldProblem,
  type FormField,
} from '@shared/blocks/form'
import type { Block } from '@shared/blocks/model'
import { templateCandidates, templateVariables } from '@shared/template-variables'
import { useProjectRoles } from '@renderer/hooks/use-project-roles'
import { unwrap } from '@renderer/lib/ipc'
import { cn } from '@renderer/lib/utils'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useBuilderStore } from '@renderer/stores/builder-store'

const inputClass =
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
}

function Field({ field, value, keyName, commit, problem, idPrefix }: FieldProps) {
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
  } else if (field.kind === 'choice') {
    input = (
      <select
        id={id}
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
        type="text"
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

/** The form of the selected task: the parameters of its module, and the keywords every task has. */
/** The variables a template task's file uses, with the way to see their values per host. */
function TemplateVariables({ src, file }: { src: string; file: string }) {
  const { t } = useTranslation()
  const roles = useProjectRoles()
  const setSection = useNavigationStore((state) => state.setSection)
  const [names, setNames] = useState<string[]>()
  useEffect(() => {
    let current = true
    void (async () => {
      for (const candidate of templateCandidates(src, file, roles)) {
        try {
          const content = await unwrap(window.playwerk.workspace.readFile({ path: candidate }))
          if (content.kind === 'text') {
            if (current) setNames(templateVariables(content.content))
            return
          }
        } catch {
          // not there: the next place
        }
      }
      if (current) setNames([])
    })()
    return () => {
      current = false
    }
  }, [src, file, roles])
  if (names === undefined || names.length === 0) return null
  return (
    <section
      className="flex flex-col gap-1 rounded-md border bg-muted/40 p-2 text-sm"
      aria-label={t('builder.template.title')}
      data-testid="template-variables"
    >
      <p>
        {t('builder.template.title')}{' '}
        {names.slice(0, 12).map((name) => (
          <code key={name} className="mr-1 font-mono text-xs text-amber-600 dark:text-amber-400">
            {name}
          </code>
        ))}
      </p>
      <button
        type="button"
        className="self-start text-xs text-primary underline"
        onClick={() => setSection('variables')}
        data-testid="template-values"
      >
        {t('builder.template.values')}
      </button>
    </section>
  )
}

export function TaskForm({
  text,
  block,
  file = '',
  onChange,
}: {
  text: string
  block: Block
  /** The file the task is in (to find the template next to it). */
  file?: string
  /** Writes the field into the text; `route` is the path of keys in the block. */
  onChange: (route: string[], field: FormField, raw: string, present: boolean) => void
}) {
  const { t } = useTranslation()
  const module = block.module
  const doc = useBuilderStore((state) => (module ? state.docs[module] : undefined))
  const loadDoc = useBuilderStore((state) => state.loadDoc)
  useEffect(() => {
    if (module && !block.module?.startsWith('ansible.builtin.include')) void loadDoc(module)
  }, [module, block.module, loadDoc])

  const values = taskValues(text, block)
  if (!values) return null
  const fields = doc && typeof doc === 'object' ? fieldsOf(doc.options) : []
  const problems = taskProblems(fields, values.params)

  return (
    <form
      className="flex flex-col gap-3 p-3"
      onSubmit={(event) => event.preventDefault()}
      aria-label={t('builder.formFor', { name: block.name ?? module ?? '' })}
      data-testid="task-form"
    >
      {module && (
        <header className="flex flex-col gap-0.5">
          <p className="font-mono text-sm font-medium text-primary" data-testid="form-module">
            {module}
          </p>
          {doc && typeof doc === 'object' && doc.shortDescription && (
            <p className="text-xs text-muted-foreground" data-testid="form-module-doc">
              {doc.shortDescription.replace(/[`*_]/g, '')}
            </p>
          )}
        </header>
      )}
      <section className="flex flex-col gap-2" aria-label={t('builder.keywords')}>
        <h3 className="text-xs font-semibold text-muted-foreground uppercase">
          {t('builder.keywords')}
        </h3>
        {TASK_FIELDS.map((field) => {
          const raw = values.keywords[field.name]
          return (
            <Field
              key={`${block.id}|${field.name}`}
              field={field}
              keyName={field.name}
              value={raw === undefined ? undefined : displayValue(raw)}
              commit={(f, key, input, present) => onChange([key], f, input, present)}
              problem={undefined}
              idPrefix={`kw-${block.id}`}
            />
          )
        })}
      </section>

      {module && (
        <section className="flex flex-col gap-2" aria-label={t('builder.parameters')}>
          <h3 className="text-xs font-semibold text-muted-foreground uppercase">
            {t('builder.parameters')} <span className="font-mono normal-case">{module}</span>
          </h3>
          {doc === 'loading' && (
            <p className="text-sm text-muted-foreground">{t('builder.loadingDoc')}</p>
          )}
          {doc === 'missing' && (
            <p className="text-sm text-muted-foreground" data-testid="doc-missing">
              {t('builder.noDoc')}
            </p>
          )}
          {/(^|\.)template$/.test(module) && typeof values.params['src'] === 'string' && (
            <TemplateVariables src={values.params['src']} file={file} />
          )}
          {values.freeForm !== undefined && (
            <Field
              field={{
                name: t('builder.freeForm'),
                kind: 'text',
                required: false,
                choices: [],
                aliases: [],
                hint: '',
              }}
              keyName={module}
              value={values.freeForm}
              commit={(f, _key, input, present) => {
                // The text of a free-form module cannot be emptied: that would remove the module.
                if (input.trim() !== '') onChange([module], f, input, present)
              }}
              problem={undefined}
              idPrefix={`free-${block.id}`}
            />
          )}
          {fields.map((field) => {
            const key = keyFor(field, values.params)
            const raw = values.params[key]
            const value = raw === undefined ? undefined : displayValue(raw)
            return (
              <Field
                key={`${block.id}|${field.name}`}
                field={field}
                keyName={key}
                value={value}
                commit={(f, keyName, input, present) =>
                  onChange([module, keyName], f, input, present)
                }
                problem={
                  problems[field.name] ??
                  (value !== undefined ? validateInput(field, value) : undefined)
                }
                idPrefix={`p-${block.id}`}
              />
            )
          })}
        </section>
      )}
    </form>
  )
}
