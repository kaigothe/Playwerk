import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { isTemplatePath, roleOfTemplate, type DiffReply, type RenderReply } from '@shared/template'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { errorMessageKey } from '@renderer/lib/ipc'
import { cn } from '@renderer/lib/utils'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useTemplateStore, type PreviewResult } from '@renderer/stores/template-store'

/** A reply that is no result: what is missing or wrong, in words. */
function Problem({ reply, path }: { reply: RenderReply | DiffReply; path: string }) {
  const { t } = useTranslation()
  const openFile = useEditorStore((state) => state.openFile)
  if (reply.status === 'ok') return null
  const text =
    reply.status === 'error'
      ? reply.message
      : reply.status === 'failed' || reply.status === 'invalid-extra'
        ? `${t(`preview.${reply.status}`)} ${reply.message}`
        : t(`preview.${reply.status}`)
  return (
    <div
      className="flex flex-col gap-2 border-b border-destructive/40 bg-destructive/10 p-3 text-sm"
      role="alert"
      data-testid="preview-problem"
    >
      <p className="break-words">{text}</p>
      {reply.status === 'error' && reply.line !== undefined && (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          onClick={() => void openFile(path, { line: reply.line! })}
          data-testid="preview-goto-line"
        >
          {t('preview.gotoLine', { line: reply.line })}
        </Button>
      )}
    </div>
  )
}

function DiffText({ text }: { text: string }) {
  return (
    <pre className="overflow-auto p-3 font-mono text-xs" data-testid="preview-diff-output">
      {text.split('\n').map((line, index) => (
        <div
          key={index}
          className={cn(
            'whitespace-pre',
            line.startsWith('+') && !line.startsWith('+++') && 'pw-diff-add',
            line.startsWith('-') && !line.startsWith('---') && 'pw-diff-del',
            line.startsWith('@@') && 'text-primary',
          )}
        >
          {line === '' ? ' ' : line}
        </div>
      ))}
    </pre>
  )
}

function Result({ result }: { result: PreviewResult }) {
  const { t } = useTranslation()
  const { reply } = result
  if (reply.status !== 'ok') return <Problem reply={reply} path={result.path} />
  if (result.kind === 'diff') {
    const diff = reply as Extract<DiffReply, { status: 'ok' }>
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <p
          className="border-b px-3 py-1.5 text-xs text-muted-foreground"
          data-testid="preview-summary"
        >
          {t(diff.changed ? 'preview.diffChanged' : 'preview.diffSame', { host: result.host })}
        </p>
        {diff.changed && <DiffText text={diff.diff} />}
      </div>
    )
  }
  const render = reply as Extract<RenderReply, { status: 'ok' }>
  const lines = render.text.replace(/\n$/, '').split('\n')
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <p
        className="border-b px-3 py-1.5 text-xs text-muted-foreground"
        data-testid="preview-summary"
      >
        {t('preview.rendered', { host: result.host, ms: render.ms })}
        {render.fromRole.length > 0 && (
          <span className="block" data-testid="preview-from-role">
            {t('preview.fromRole', { names: render.fromRole.join(', ') })}
          </span>
        )}
      </p>
      <pre
        className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs"
        data-testid="preview-output"
      >
        {lines.map((line, index) => (
          <div key={index} className="flex gap-3">
            <span className="w-6 shrink-0 text-right text-muted-foreground select-none">
              {index + 1}
            </span>
            <span className="whitespace-pre">{line === '' ? ' ' : line}</span>
          </div>
        ))}
      </pre>
    </div>
  )
}

/** Right of the editor: the open template, rendered for a server, or compared with the file on the server. */
export function PreviewTab({ path }: { path: string | undefined }) {
  const { t } = useTranslation()
  const store = useTemplateStore()
  const inventory = useInventoryStore((state) => state.result)
  const hosts = inventory?.status === 'ok' ? Object.keys(inventory.model.hosts).sort() : []
  const context = path ? store.contexts[path] : undefined
  const isTemplate = path !== undefined && isTemplatePath(path)

  // The server defaults to the first one; the plays and targets are asked once per template.
  useEffect(() => {
    if (store.host === '' && hosts.length > 0) store.setHost(hosts[0]!)
  })
  useEffect(() => {
    if (path && isTemplate) void useTemplateStore.getState().loadContext(path)
  }, [path, isTemplate])

  if (!path || !isTemplate) {
    return (
      <p className="px-3 py-2 text-sm text-muted-foreground" data-testid="preview-none">
        {t('preview.noTemplate')}
      </p>
    )
  }
  const result = store.result?.path === path ? store.result : undefined
  const role = roleOfTemplate(path)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-2 border-b p-3 text-sm">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">{t('preview.host')}</span>
          <select
            value={store.host}
            onChange={(event) => store.setHost(event.target.value)}
            className="h-8 rounded-md border bg-background px-2"
            disabled={hosts.length === 0}
            data-testid="preview-host"
          >
            {hosts.length === 0 && <option value="">{t('preview.noHosts')}</option>}
            {hosts.map((host) => (
              <option key={host} value={host}>
                {host}
              </option>
            ))}
          </select>
        </label>
        {(context?.plays.length ?? 0) > 0 && (
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">{t('preview.play')}</span>
            <select
              value={store.playKey}
              onChange={(event) => store.setPlayKey(event.target.value)}
              className="h-8 rounded-md border bg-background px-2"
              data-testid="preview-play"
            >
              <option value="">{t('preview.noPlay')}</option>
              {context!.plays.map((play) => (
                <option
                  key={`${play.playbook}\n${play.play}`}
                  value={`${play.playbook}\n${play.play}`}
                >
                  {play.play} · {play.playbook}
                </option>
              ))}
            </select>
          </label>
        )}
        <details>
          <summary className="cursor-pointer text-xs text-muted-foreground">
            {t('preview.extra')}
          </summary>
          <textarea
            value={store.extraVars}
            onChange={(event) => store.setExtraVars(event.target.value)}
            spellCheck={false}
            rows={4}
            placeholder={t('preview.extraPlaceholder')}
            className="mt-1 w-full rounded-md border bg-background p-2 font-mono text-xs"
            data-testid="preview-extra"
          />
        </details>
        <p className="text-xs text-muted-foreground">{t('preview.savedNote')}</p>
        {role && (
          <p className="text-xs text-muted-foreground">
            {t('preview.roleNote', { role: role.split('/').pop() })}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={() => void store.render(path)}
            disabled={store.host === '' || store.running !== undefined}
            data-testid="preview-render"
          >
            {t('preview.render')}
          </Button>
          <label className="flex items-center gap-1.5 text-xs">
            <input
              type="checkbox"
              checked={store.auto}
              onChange={(event) => store.setAuto(event.target.checked)}
              data-testid="preview-auto"
            />
            {t('preview.auto')}
          </label>
        </div>
        <div className="flex gap-2">
          <input
            value={store.dest}
            onChange={(event) => store.setDest(event.target.value)}
            list="preview-dests"
            spellCheck={false}
            placeholder={t('preview.destPlaceholder')}
            aria-label={t('preview.dest')}
            className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 font-mono text-xs"
            data-testid="preview-dest"
          />
          <datalist id="preview-dests">
            {context?.dests.map((dest) => (
              <option key={dest} value={dest} />
            ))}
          </datalist>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void store.diff(path)}
            disabled={store.host === '' || store.dest.trim() === '' || store.running !== undefined}
            title={t('preview.diffHint')}
            data-testid="preview-diff"
          >
            {t('preview.diff')}
          </Button>
        </div>
      </div>
      {store.running && (
        <Busy
          label={t(store.running === 'render' ? 'preview.rendering' : 'preview.comparing')}
          className="px-3 py-2"
        />
      )}
      {store.error && (
        <p className="px-3 py-2 text-xs text-destructive" role="alert">
          {t(errorMessageKey(store.error))}
        </p>
      )}
      {result && !store.running && <Result result={result} />}
    </div>
  )
}
