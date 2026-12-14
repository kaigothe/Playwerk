import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  displayValue,
  fieldsOf,
  keyFor,
  taskProblems,
  taskValues,
  TASK_FIELDS,
  validateInput,
  type FormField,
} from '@shared/blocks/form'
import type { Block } from '@shared/blocks/model'
import { templateCandidates, templateVariables } from '@shared/template-variables'
import { useProjectRoles } from '@renderer/hooks/use-project-roles'
import { unwrap } from '@renderer/lib/ipc'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useBuilderStore } from '@renderer/stores/builder-store'
import { Field } from './form-field'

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
