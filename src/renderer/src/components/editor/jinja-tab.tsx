import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { EvaluateReply } from '@shared/template'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import {
  applyCompletion,
  completionContext,
  MAGIC_NAMES,
  matchNames,
} from '@renderer/lib/jinja-complete'
import { errorMessageKey } from '@renderer/lib/ipc'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useJinjaStore } from '@renderer/stores/jinja-store'

/** While the module index is being read, an empty answer is asked for again after this long. */
const RETRY_MS = 1500

/** Filter or test names that begin with what is typed, from the module index (`ansible-doc`): the short name for ansible.builtin, else the full name. */
function useNameSuggestions(kind: 'filter' | 'test' | undefined, prefix: string): string[] {
  const [found, setFound] = useState<{ key: string; names: string[] }>({ key: '', names: [] })
  const key = `${kind}:${prefix}`
  useEffect(() => {
    if (!kind) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = () => {
      void window.playwerk.modules
        .search({ query: prefix, type: kind, limit: 40 })
        .then((result) => {
          if (!alive || !result.ok) return
          const wanted = prefix.toLowerCase()
          const names = result.value.hits
            // By the short name (`up` finds `community.general.upcase`) or by the full name typed so far.
            .filter((hit) => {
              const short = hit.name.split('.').pop()!.toLowerCase()
              return (
                (short.startsWith(wanted) || hit.name.toLowerCase().startsWith(wanted)) &&
                hit.name !== prefix
              )
            })
            .map((hit) =>
              hit.collection === 'ansible.builtin' ? hit.name.split('.').pop()! : hit.name,
            )
          setFound({ key, names: [...new Set(names)].slice(0, 8) })
          // The index is still being read (it starts with the first question): ask again in a moment,
          // so that the list fills by itself instead of staying empty until the next keystroke.
          const state = result.value.status.state
          if (names.length === 0 && (state === 'idle' || state === 'building'))
            timer = setTimeout(ask, RETRY_MS)
        })
    }
    timer = setTimeout(ask, 120)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [kind, prefix, key])
  return kind && found.key === key ? found.names : []
}

function Result({ result }: { result: EvaluateReply }) {
  const { t } = useTranslation()
  if (result.status === 'ok') {
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-testid="jinja-ok">
        <p className="flex items-center gap-2 border-b px-3 py-1.5 text-xs text-muted-foreground">
          <span className="pw-badge bg-accent text-accent-foreground" data-testid="jinja-type">
            {t(`jinja.type.${result.type}`)}
          </span>
          {t('jinja.took', { ms: result.ms })}
        </p>
        <pre
          className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs whitespace-pre-wrap"
          data-testid="jinja-result"
        >
          {result.text}
        </pre>
      </div>
    )
  }
  const text =
    result.status === 'error'
      ? result.message
      : result.status === 'failed' || result.status === 'invalid-extra'
        ? `${t(`preview.${result.status}`)} ${result.message}`
        : t(`preview.${result.status}`)
  return (
    <div
      className="border-b border-destructive/40 bg-destructive/10 p-3 text-sm"
      role="alert"
      data-testid="jinja-problem"
    >
      <p className="break-words">{text}</p>
      {result.status === 'error' && result.line !== undefined && (
        <p className="mt-1 text-xs text-muted-foreground">
          {t('jinja.line', { line: result.line })}
        </p>
      )}
    </div>
  )
}

/** The Jinja playground: try an expression or a template with the values of a server, or with values typed here. */
export function JinjaTab() {
  const { t } = useTranslation()
  const store = useJinjaStore()
  const inventory = useInventoryStore((state) => state.result)
  const hosts = inventory?.status === 'ok' ? Object.keys(inventory.model.hosts).sort() : []
  const area = useRef<HTMLTextAreaElement>(null)
  const [caret, setCaret] = useState(0)
  const [dismissed, setDismissed] = useState('')

  const context = completionContext(store.input, caret)
  const remoteKind = context && context.kind !== 'variable' ? context.kind : undefined
  const own = useMemo(() => {
    // The names the user typed as own values count as variables too.
    const typed = [...store.extraVars.matchAll(/^([A-Za-z_]\w*)\s*:/gm)].map((match) => match[1]!)
    return [...MAGIC_NAMES, ...store.variableNames, ...typed]
  }, [store.variableNames, store.extraVars])
  const remote = useNameSuggestions(remoteKind, context?.prefix ?? '')
  const suggestions = !context
    ? []
    : remoteKind === undefined
      ? matchNames(own, context.prefix)
      : remote
  const shown = suggestions.length > 0 && dismissed !== `${store.input}:${caret}`

  const pick = (name: string) => {
    if (!context) return
    const next = applyCompletion(store.input, caret, context, name)
    store.setInput(next.text)
    setCaret(next.caret)
    requestAnimationFrame(() => {
      area.current?.focus()
      area.current?.setSelectionRange(next.caret, next.caret)
    })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-2 border-b p-3 text-sm">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">{t('jinja.host')}</span>
          <select
            value={store.host}
            onChange={(event) => store.setHost(event.target.value)}
            className="h-8 rounded-md border bg-background px-2"
            data-testid="jinja-host"
          >
            <option value="">{t('jinja.noHost')}</option>
            {hosts.map((host) => (
              <option key={host} value={host}>
                {host}
              </option>
            ))}
          </select>
        </label>
        <div className="relative">
          <textarea
            ref={area}
            value={store.input}
            onChange={(event) => {
              store.setInput(event.target.value)
              setCaret(event.target.selectionStart)
            }}
            onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault()
                void store.evaluate()
              } else if (shown && event.key === 'Tab') {
                event.preventDefault()
                pick(suggestions[0]!)
              } else if (shown && event.key === 'Escape') {
                event.stopPropagation()
                setDismissed(`${store.input}:${caret}`)
              }
            }}
            rows={4}
            spellCheck={false}
            placeholder={t('jinja.placeholder')}
            aria-label={t('jinja.input')}
            className="w-full rounded-md border bg-background p-2 font-mono text-xs"
            data-testid="jinja-input"
          />
          {shown && (
            <ul
              role="listbox"
              aria-label={t('jinja.suggestions')}
              className="absolute right-0 left-0 z-10 mt-0.5 max-h-40 overflow-auto rounded-md border bg-popover p-1 text-xs shadow-md"
              data-testid="jinja-suggestions"
            >
              {suggestions.map((name, index) => (
                <li key={name}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={index === 0}
                    onMouseDown={(event) => {
                      event.preventDefault()
                      pick(name)
                    }}
                    className={`w-full rounded-sm px-2 py-1 text-left font-mono ${index === 0 ? 'bg-accent' : 'hover:bg-accent/50'}`}
                    data-testid={`jinja-suggestion-${name}`}
                  >
                    {name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <details>
          <summary className="cursor-pointer text-xs text-muted-foreground">
            {t('preview.extra')}
          </summary>
          <textarea
            value={store.extraVars}
            onChange={(event) => store.setExtraVars(event.target.value)}
            spellCheck={false}
            rows={3}
            placeholder={t('preview.extraPlaceholder')}
            className="mt-1 w-full rounded-md border bg-background p-2 font-mono text-xs"
            data-testid="jinja-extra"
          />
        </details>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            onClick={() => void store.evaluate()}
            disabled={store.input.trim() === '' || store.running}
            data-testid="jinja-run"
          >
            {t('jinja.run')}
          </Button>
          <span className="text-xs text-muted-foreground">{t('jinja.shortcut')}</span>
        </div>
      </div>
      {store.running && <Busy label={t('jinja.running')} className="px-3 py-2" />}
      {store.error && (
        <p className="px-3 py-2 text-xs text-destructive" role="alert">
          {t(errorMessageKey(store.error))}
        </p>
      )}
      {store.result && !store.running && <Result result={store.result} />}
      {store.history.length > 0 && (
        <details className="border-t px-3 py-2 text-xs" data-testid="jinja-history">
          <summary className="cursor-pointer text-muted-foreground">{t('jinja.history')}</summary>
          <ul className="mt-1 flex max-h-32 flex-col gap-0.5 overflow-auto">
            {store.history.map((entry) => (
              <li key={entry}>
                <button
                  type="button"
                  onClick={() => store.setInput(entry)}
                  className="w-full truncate rounded-sm px-1.5 py-0.5 text-left font-mono hover:bg-accent/50"
                  title={entry}
                >
                  {entry.replace(/\s+/g, ' ')}
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={store.clearHistory}
            className="mt-1 text-muted-foreground underline"
          >
            {t('jinja.clearHistory')}
          </button>
        </details>
      )}
    </div>
  )
}
