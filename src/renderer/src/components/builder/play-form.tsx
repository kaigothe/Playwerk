import { useMemo, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { parse } from 'yaml'
import {
  displayValue,
  isOn,
  PLAY_FIELDS,
  PLAY_GROUPS,
  playValues,
  validateInput,
  type FormField,
  type PlayField,
  type PlayGroup,
} from '@shared/blocks/form'
import type { Block } from '@shared/blocks/model'
import { hostsOfPattern } from '@shared/environments'
import { EnvironmentBadge } from '@renderer/components/environments/environment-badge'
import { IconButton } from '@renderer/components/ui/icon-button'
import { useHostEnvironments, useInventoryModel } from '@renderer/hooks/use-environments'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useText } from '@renderer/settings/text'
import { Field, inputClass } from './form-field'

type Commit = (route: string[], field: FormField, raw: string, present: boolean) => void

/** The servers a `hosts:` pattern matches in the inventory, with the colour of their environment. */
function HostsInfo({ pattern }: { pattern: string }) {
  const t = useText()
  const model = useInventoryModel()
  const environments = useHostEnvironments()
  if (!model || pattern.trim() === '' || /\{\{|\{%/.test(pattern)) return null
  const hosts = hostsOfPattern(model, pattern.trim())
  const seen = new Set<string>()
  const badges = hosts.flatMap((host) => {
    const value = environments[host]
    const name = value?.environment?.name
    if (!value || !name || seen.has(name)) return []
    seen.add(name)
    return [{ host, value }]
  })
  return (
    <div className="flex flex-col gap-0.5" data-testid="play-hosts-info">
      <p
        className="text-xs text-muted-foreground"
        data-testid="play-hosts-count"
        data-count={hosts.length}
      >
        {hosts.length === 0
          ? t('builder.play.hitsNone')
          : t('builder.play.hits', { count: hosts.length })}
      </p>
      {badges.map(({ host, value }) => (
        <EnvironmentBadge key={host} value={value} />
      ))}
    </div>
  )
}

/** The variables of the play, one below the other: name, then value; add and remove. */
function VarsEditor({
  values,
  commit,
  field,
}: {
  values: unknown
  commit: Commit
  field: PlayField
}) {
  const t = useText()
  const vars =
    values && typeof values === 'object' && !Array.isArray(values)
      ? (values as Record<string, unknown>)
      : {}
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const typed = (raw: string): unknown => {
    try {
      const parsed: unknown = parse(raw)
      return parsed === undefined ? raw : parsed
    } catch {
      return raw
    }
  }
  const write = (next: Record<string, unknown>) =>
    commit(
      ['vars'],
      field,
      Object.keys(next).length === 0 ? '' : JSON.stringify(next),
      values !== undefined,
    )
  return (
    <div className="flex flex-col gap-2" data-testid="play-vars">
      {Object.keys(vars).length === 0 && (
        <p className="text-xs text-muted-foreground">{t('builder.play.varNone')}</p>
      )}
      {Object.entries(vars).map(([key, entry]) => {
        const shown = typeof entry === 'string' ? entry : JSON.stringify(entry)
        return (
          <div key={key} className="flex flex-col gap-1" data-testid="play-var" data-name={key}>
            <div className="flex items-center gap-1">
              <span className="min-w-0 flex-1 font-mono text-xs break-all">{key}</span>
              <IconButton
                label={t('builder.play.varRemove', { name: key })}
                onClick={() => {
                  const { [key]: _removed, ...rest } = vars
                  write(rest)
                }}
                testId="play-var-remove"
              >
                <Trash2 aria-hidden />
              </IconButton>
            </div>
            <input
              key={`${key}-${shown}`}
              defaultValue={shown}
              aria-label={key}
              className={`${inputClass} w-full font-mono`}
              data-testid="play-var-value"
              onBlur={(event) => {
                if (event.target.value !== shown)
                  write({ ...vars, [key]: typed(event.target.value) })
              }}
            />
          </div>
        )
      })}
      <div className="flex flex-col gap-1.5">
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={t('builder.play.varName')}
          aria-label={t('builder.play.varName')}
          className={`${inputClass} w-full`}
          data-testid="play-var-new-name"
        />
        <input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={t('builder.play.varValue')}
          aria-label={t('builder.play.varValue')}
          className={`${inputClass} w-full`}
          data-testid="play-var-new-value"
        />
        <button
          type="button"
          disabled={!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || value === ''}
          onClick={() => {
            write({ ...vars, [name]: typed(value) })
            setName('')
            setValue('')
          }}
          className="flex items-center gap-1 self-start rounded-md border px-2 py-1 text-xs hover:bg-accent disabled:opacity-50"
          data-testid="play-var-add"
        >
          <Plus className="size-3.5" aria-hidden />
          {t('builder.play.varAdd')}
        </button>
      </div>
    </div>
  )
}

/** The files named in `vars_files`, each with a way to open it. */
function VarsFiles({ files }: { files: unknown }) {
  const t = useText()
  const openFile = useEditorStore((state) => state.openFile)
  const setSection = useNavigationStore((state) => state.setSection)
  const names = Array.isArray(files)
    ? files.filter((entry): entry is string => typeof entry === 'string')
    : []
  const literal = names.filter((name) => !/\{\{|\{%/.test(name))
  if (literal.length === 0) return null
  return (
    <ul className="flex flex-col gap-0.5" data-testid="play-vars-files">
      {literal.map((path) => (
        <li key={path}>
          <button
            type="button"
            className="font-mono text-xs text-primary hover:underline"
            title={t('builder.play.openFile', { path })}
            onClick={() => {
              setSection('editor')
              void openFile(path)
            }}
            data-testid="play-vars-file"
          >
            {path}
          </button>
        </li>
      ))}
    </ul>
  )
}

/** The form of the selected play: its name, servers, rights and the keywords that steer its run (M8-09). */
export function PlayForm({
  text,
  block,
  onChange,
}: {
  text: string
  block: Block
  /** Writes the field into the text; `route` is the path of keys in the block. */
  onChange: Commit
}) {
  const t = useText()
  const values = playValues(text, block)
  const model = useInventoryModel()
  // `all`, the groups and the servers of the inventory, for the field `hosts`.
  const hostNames = useMemo(
    () =>
      model
        ? ['all', ...Object.keys(model.groups).sort(), ...Object.keys(model.hosts).sort()]
        : undefined,
    [model],
  )
  const fields = useMemo(
    () => PLAY_FIELDS.map((field) => ({ ...field, hint: t(`builder.play.hint.${field.name}`) })),
    [t],
  )
  if (!values) return null

  const known = values.known
  const render = (field: PlayField) => {
    const raw = known[field.name]
    const value = raw === undefined ? undefined : displayValue(raw)
    const problem = value === undefined ? undefined : validateInput(field, value)
    if (field.name === 'vars')
      return (
        <div
          key={field.name}
          className="flex flex-col gap-1"
          data-testid="form-field"
          data-field="vars"
        >
          <span className="text-xs font-medium">{field.name}</span>
          <p className="text-xs text-muted-foreground">{field.hint}</p>
          <VarsEditor values={raw} commit={onChange} field={field} />
        </div>
      )
    return (
      <Field
        key={`${block.id}|${field.name}`}
        field={field}
        keyName={field.name}
        value={value}
        commit={(f, key, input, present) => onChange([key], f, input, present)}
        problem={problem}
        idPrefix={`play-${block.id}`}
        disabled={field.name === 'become_user' && !isOn(known['become'])}
        {...(field.name === 'hosts' && hostNames && { suggestions: hostNames })}
        extra={
          field.name === 'hosts' ? (
            <HostsInfo pattern={value ?? ''} />
          ) : field.name === 'vars_files' ? (
            <VarsFiles files={raw} />
          ) : undefined
        }
      />
    )
  }

  const inGroup = (group: PlayGroup) => fields.filter((field) => field.group === group)
  const otherKeys = Object.entries(values.others)

  return (
    <form
      className="flex flex-col gap-3 p-3"
      onSubmit={(event) => event.preventDefault()}
      aria-label={t('builder.play.title')}
      data-testid="play-form"
    >
      <section className="flex flex-col gap-2" data-testid="play-group-general">
        <h3 className="text-xs font-semibold text-muted-foreground uppercase">
          {t('builder.play.group.general')}
        </h3>
        {inGroup('general').map(render)}
      </section>
      {PLAY_GROUPS.filter((group) => group !== 'general').map((group) => {
        const has = inGroup(group).some((field) => known[field.name] !== undefined)
        return (
          <details
            // A group with a key set is open; the open state follows when a key appears or goes.
            key={`${group}-${has}`}
            open={has}
            className="flex flex-col gap-2 rounded-md border px-2 py-1.5"
            data-testid={`play-group-${group}`}
            data-open={has || undefined}
          >
            <summary className="cursor-pointer text-xs font-semibold text-muted-foreground uppercase">
              {t(`builder.play.group.${group}`)}
            </summary>
            <div className="mt-2 flex flex-col gap-2">{inGroup(group).map(render)}</div>
          </details>
        )
      })}
      {otherKeys.length > 0 && (
        <section className="flex flex-col gap-1" data-testid="play-others">
          <h3 className="text-xs font-semibold text-muted-foreground uppercase">
            {t('builder.play.others')}
          </h3>
          <p className="text-xs text-muted-foreground">{t('builder.play.othersHint')}</p>
          <dl className="flex flex-col gap-0.5">
            {otherKeys.map(([key, value]) => (
              <div key={key} className="flex flex-col" data-testid="play-other" data-key={key}>
                <dt className="font-mono text-xs">{key}</dt>
                <dd className="font-mono text-xs break-all text-muted-foreground">
                  {typeof value === 'string' ? value : JSON.stringify(value)}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </form>
  )
}
