import { useEffect, useMemo, useRef, useState } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { useText } from './text'
import {
  Activity,
  FileCode,
  GitBranch,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Wrench,
} from 'lucide-react'
import type { SettingCategoryKey, SettingDef } from '@shared/settings/registry'
import { cn } from '@renderer/lib/utils'
import { SettingControl } from './controls'
import type { CustomProps } from './custom'
import { matchesQuery, queryWords } from './search'

export interface CategoryDef {
  key: string
  titleKey: string
  icon?: string
}

const ICONS: Record<string, ComponentType<{ className?: string }>> = {
  SlidersHorizontal,
  FileCode,
  Terminal,
  Activity,
  GitBranch,
  Sparkles,
  Wrench,
}

interface Props {
  defs: readonly SettingDef[]
  categories: readonly CategoryDef[]
  values: Record<string, unknown>
  /** Saves a value; `null` removes a text setting. */
  onChange: (key: string, value: unknown) => void
  /** The components entries can name; see `customComponents`. */
  components: Record<string, ComponentType<CustomProps>>
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function hasDefault(def: SettingDef): def is Extract<SettingDef, { default: unknown }> {
  return 'default' in def
}

/** Wraps the words of the query in the text with a highlight. */
function Highlight({ text, words }: { text: string; words: string[] }): ReactNode {
  if (words.length === 0) return text
  const escaped = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const parts = text.split(new RegExp(`(${escaped.join('|')})`, 'gi'))
  return parts.map((part, index) =>
    index % 2 === 1 ? (
      <mark key={index} className="rounded-sm bg-primary/30 text-foreground">
        {part}
      </mark>
    ) : (
      part
    ),
  )
}

function SettingRow({
  def,
  values,
  onChange,
  components,
  words,
  dimmed,
}: {
  def: SettingDef
  values: Record<string, unknown>
  onChange: Props['onChange']
  components: Props['components']
  words: string[]
  /** Shown, but quieter: what it depends on is not switched on. */
  dimmed: boolean
}) {
  const t = useText()
  const id = `setting-input-${def.key}`
  const Component = def.component ? components[def.component] : undefined
  const Extra = def.extra ? components[def.extra] : undefined

  // A panel is only a place in the view; it draws its own heading.
  if (def.type === 'panel')
    return (
      <div data-testid={`setting-${def.key}`}>{Component && <Component def={def} id={id} />}</div>
    )

  const value = values[def.key] ?? (hasDefault(def) ? def.default : undefined)
  const changed = hasDefault(def)
    ? !sameValue(value, def.default)
    : values[def.key] !== undefined && values[def.key] !== ''
  const canReset = changed && !(def.type === 'path' && def.ownReset)
  const reset = () => onChange(def.key, hasDefault(def) ? def.default : null)

  const title = <Highlight text={t(def.titleKey)} words={words} />
  const description = def.descriptionKey && (
    <span className="block text-xs text-muted-foreground">
      <Highlight text={t(def.descriptionKey)} words={words} />
    </span>
  )
  const marker = changed && (
    <span
      className="size-1.5 shrink-0 rounded-full bg-primary"
      title={t('settings.modified')}
      aria-label={t('settings.modified')}
      data-testid={`setting-modified-${def.key}`}
    />
  )
  const resetButton = canReset && (
    <button
      type="button"
      onClick={reset}
      className="ml-auto text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
      data-testid={`setting-reset-${def.key}`}
    >
      {t('settings.resetToDefault')}
    </button>
  )

  return (
    <div
      className={cn('flex flex-col gap-1.5', dimmed && 'opacity-55')}
      data-testid={`setting-${def.key}`}
      data-changed={changed || undefined}
      data-dimmed={dimmed || undefined}
    >
      {def.type === 'boolean' ? (
        <div className="flex items-start gap-2 text-sm">
          <SettingControl
            def={def}
            id={id}
            value={value}
            onChange={(next) => onChange(def.key, next)}
          />
          <label htmlFor={id} className="flex-1">
            {title}
            {description}
          </label>
          {marker}
          {resetButton}
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 text-sm">
            <label htmlFor={id}>{title}</label>
            {marker}
            {resetButton}
          </div>
          {description}
          {Component ? (
            <Component def={def} id={id} />
          ) : def.type === 'custom' ? null : (
            <SettingControl
              def={def}
              id={id}
              value={value}
              onChange={(next) => onChange(def.key, next)}
            />
          )}
        </>
      )}
      {def.type === 'enum' && def.optionDescriptionPrefix && (
        <p
          className="text-xs text-muted-foreground"
          data-testid={`setting-option-description-${def.key}`}
        >
          {t(`${def.optionDescriptionPrefix}.${String(value)}`)}
        </p>
      )}
      {Extra && <Extra def={def} id={id} />}
    </div>
  )
}

/**
 * The settings, drawn from their descriptions (M8-02): the categories on the left, the settings of
 * the chosen category on the right, and a search above that looks through all of them.
 */
export function SettingsPage({ defs, categories, values, onChange, components }: Props) {
  const t = useText()
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<string>(categories[0]?.key ?? '')
  const search = useRef<HTMLInputElement>(null)

  // The search has the focus as soon as the area opens; Cmd/Ctrl+F brings it back.
  useEffect(() => {
    search.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        search.current?.focus()
        search.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const words = queryWords(query)
  const searching = words.length > 0

  /** Whether the setting this one depends on has the value that switches it on. */
  const isOn = (def: SettingDef): boolean => {
    if (!def.when) return true
    // A setting that was never changed has its default.
    const other = defs.find((entry) => entry.key === def.when?.key)
    const fallback = other && hasDefault(other) ? other.default : undefined
    return (values[def.when.key] ?? fallback) === def.when.equals
  }

  const visible = useMemo(
    () => defs.filter((def) => !def.hidden && (isOn(def) || def.when?.otherwise === 'dim')),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isOn only reads `defs` and `values`
    [defs, values],
  )

  const categoryTitle = (key: string) => {
    const category = categories.find((entry) => entry.key === key)
    return category ? t(category.titleKey) : key
  }

  const matches = useMemo(() => {
    if (!searching) return visible
    return visible.filter((def) =>
      matchesQuery(
        [
          t(def.titleKey),
          def.descriptionKey ? t(def.descriptionKey) : '',
          ...(def.keywords ?? []),
          categoryTitle(def.category),
        ].join(' '),
        query,
      ),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps -- categoryTitle only reads `categories` and `t`
  }, [visible, searching, query, t, categories])

  const countOf = (key: string) => matches.filter((def) => def.category === key).length
  const shownCategories = categories.filter((category) =>
    searching ? countOf(category.key) > 0 : visible.some((def) => def.category === category.key),
  )
  const listed = searching
    ? shownCategories
    : shownCategories.filter((category) => category.key === chosen)
  // The chosen category may be gone (a dependent setting hid its last entry): fall back to the first.
  const fallback = !searching && listed.length === 0 ? shownCategories.slice(0, 1) : listed

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <input
        ref={search}
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && query !== '') {
            event.preventDefault()
            event.stopPropagation()
            setQuery('')
          }
        }}
        placeholder={t('settings.searchPlaceholder')}
        aria-label={t('settings.search')}
        className="h-9 w-full max-w-xl rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        data-testid="settings-search"
      />
      <div className="flex min-h-0 flex-1 gap-6">
        <nav
          aria-label={t('settings.categories')}
          className="flex w-52 shrink-0 flex-col gap-0.5 overflow-auto"
        >
          {shownCategories.map((category) => {
            const Icon = category.icon ? ICONS[category.icon] : undefined
            const active = searching ? false : (fallback[0]?.key ?? chosen) === category.key
            return (
              <button
                key={category.key}
                type="button"
                aria-current={active ? 'true' : undefined}
                onClick={() => {
                  setChosen(category.key)
                  setQuery('')
                }}
                className={cn(
                  'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  active ? 'bg-accent' : 'text-muted-foreground hover:bg-accent/50',
                )}
                data-testid={`settings-category-${category.key}`}
              >
                {Icon && <Icon className="size-4 shrink-0" />}
                <span className="flex-1 truncate">{t(category.titleKey)}</span>
                {searching && (
                  <span
                    className="text-xs text-muted-foreground"
                    data-testid={`settings-count-${category.key}`}
                  >
                    {countOf(category.key)}
                  </span>
                )}
              </button>
            )
          })}
        </nav>
        <div
          className="relative flex min-w-0 flex-1 flex-col gap-8 overflow-auto pr-2"
          data-testid="settings-content"
        >
          {searching && matches.length === 0 && (
            <p className="text-sm text-muted-foreground" role="status" data-testid="settings-empty">
              {t('settings.noResults', { query })}
            </p>
          )}
          {fallback.map((category) => (
            <section
              key={category.key}
              className="flex max-w-2xl flex-col gap-5"
              data-testid={`settings-section-${category.key as SettingCategoryKey}`}
            >
              <h2 className="font-display text-base">{t(category.titleKey)}</h2>
              {matches
                .filter((def) => def.category === category.key)
                .map((def) => (
                  <SettingRow
                    key={def.key}
                    def={def}
                    values={values}
                    onChange={onChange}
                    components={components}
                    words={words}
                    dimmed={!isOn(def)}
                  />
                ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
