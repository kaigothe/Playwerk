import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { InventoryChange, InventoryModel } from '@shared/inventory'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { cn } from '@renderer/lib/utils'
import { useInventoryStore } from '@renderer/stores/inventory-store'

const CONNECTION = [
  ['ansible_host', 'host'],
  ['ansible_user', 'user'],
  ['ansible_port', 'port'],
] as const

const field =
  'rounded-md border bg-background px-2 py-1.5 text-sm outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60'

const text = (value: unknown): string =>
  value === undefined || value === null
    ? ''
    : typeof value === 'string'
      ? value
      : (JSON.stringify(value) ?? '')

/** `key=value` per line; lines without `=` or with an empty key are ignored. */
function parseExtraVars(source: string): Record<string, string> {
  const vars: Record<string, string> = {}
  for (const line of source.split('\n')) {
    const at = line.indexOf('=')
    if (at <= 0) continue
    vars[line.slice(0, at).trim()] = line.slice(at + 1).trim()
  }
  return vars
}

function HostForm({ model, host }: { model: InventoryModel; host: string | undefined }) {
  const { t } = useTranslation()
  const propose = useInventoryStore((state) => state.propose)
  const close = useInventoryStore((state) => state.closeForm)
  const existing = host === undefined ? undefined : model.hosts[host]
  const groupNames = Object.keys(model.groups).filter((name) => name !== 'all')

  const [name, setName] = useState(host ?? '')
  const [connection, setConnection] = useState<Record<string, string>>(() =>
    Object.fromEntries(CONNECTION.map(([key]) => [key, text(existing?.vars[key])])),
  )
  const [groups, setGroups] = useState<string[]>(existing?.groups ?? [])
  const [extra, setExtra] = useState('')
  const [varsIn, setVarsIn] = useState<'inventory' | 'host_vars'>('inventory')
  const valid = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!valid) return
    // Only what the user changed is sent: the values shown for an existing host include what its groups set.
    const vars: Record<string, string> = {}
    for (const [key] of CONNECTION) {
      if (connection[key] !== text(existing?.vars[key])) vars[key] = connection[key] ?? ''
    }
    Object.assign(vars, parseExtraVars(extra))
    const change: InventoryChange = { type: 'saveHost', name, groups, vars, varsIn }
    void propose(change)
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <DialogTitle className="font-display text-lg">
        {t(existing ? 'inventory.edit.hostTitle' : 'inventory.edit.newHostTitle')}
      </DialogTitle>
      <DialogDescription>{t('inventory.edit.hostText')}</DialogDescription>
      <label className="flex flex-col gap-1 text-sm">
        {t('inventory.edit.name')}
        <input
          autoFocus={!existing}
          disabled={existing !== undefined}
          value={name}
          onChange={(event) => setName(event.target.value)}
          className={field}
          data-testid="host-name"
        />
      </label>
      <div className="grid grid-cols-3 gap-2">
        {CONNECTION.map(([key, label]) => (
          <label key={key} className="flex flex-col gap-1 text-sm">
            {t(`inventory.edit.${label}`)}
            <input
              value={connection[key] ?? ''}
              onChange={(event) => setConnection({ ...connection, [key]: event.target.value })}
              className={field}
              data-testid={`host-${label}`}
            />
          </label>
        ))}
      </div>
      <fieldset className="flex flex-col gap-1 text-sm">
        <legend className="mb-1">{t('inventory.groups')}</legend>
        <div className="flex max-h-28 flex-wrap gap-x-4 gap-y-1 overflow-auto">
          {groupNames.map((group) => (
            <label key={group} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={groups.includes(group)}
                onChange={(event) =>
                  setGroups(
                    event.target.checked ? [...groups, group] : groups.filter((g) => g !== group),
                  )
                }
                data-testid={`host-group-${group}`}
              />
              {group}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex flex-col gap-1 text-sm">
        {t('inventory.edit.extra')}
        <textarea
          rows={3}
          value={extra}
          onChange={(event) => setExtra(event.target.value)}
          placeholder="key=value"
          className={cn(field, 'font-mono text-xs')}
          data-testid="host-extra"
        />
        <span className="text-xs text-muted-foreground">{t('inventory.edit.extraHint')}</span>
      </label>
      <label className="flex items-center gap-2 text-sm">
        {t('inventory.edit.varsIn')}
        <select
          value={varsIn}
          onChange={(event) => setVarsIn(event.target.value as 'inventory' | 'host_vars')}
          className={field}
          data-testid="host-vars-in"
        >
          <option value="inventory">{t('inventory.edit.inInventory')}</option>
          <option value="host_vars">host_vars/{name || '…'}.yml</option>
        </select>
      </label>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={close}>
          {t('inventory.edit.cancel')}
        </Button>
        <Button type="submit" disabled={!valid} data-testid="host-submit">
          {t('inventory.edit.review')}
        </Button>
      </DialogFooter>
    </form>
  )
}

function GroupForm({
  model,
  op,
  name: given,
}: {
  model: InventoryModel
  op: 'add' | 'rename' | 'move'
  name: string | undefined
}) {
  const { t } = useTranslation()
  const propose = useInventoryStore((state) => state.propose)
  const close = useInventoryStore((state) => state.closeForm)
  const [name, setName] = useState(
    op === 'rename' ? (given ?? '') : op === 'move' ? (given ?? '') : '',
  )
  const [parent, setParent] = useState('')
  const others = Object.keys(model.groups).filter((group) => group !== 'all' && group !== given)
  const valid = /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && (op !== 'rename' || name !== given)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!valid) return
    const parentValue = parent === '' ? undefined : parent
    const change: InventoryChange =
      op === 'add'
        ? { type: 'addGroup', name, parent: parentValue }
        : op === 'rename'
          ? { type: 'renameGroup', from: given!, to: name }
          : { type: 'moveGroup', name: given!, parent: parentValue }
    void propose(change)
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <DialogTitle className="font-display text-lg">{t(`inventory.edit.group.${op}`)}</DialogTitle>
      <DialogDescription>{t(`inventory.edit.group.${op}Text`, { name: given })}</DialogDescription>
      {op !== 'move' && (
        <label className="flex flex-col gap-1 text-sm">
          {t('inventory.edit.name')}
          <input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={field}
            data-testid="group-name"
          />
        </label>
      )}
      {op !== 'rename' && (
        <label className="flex flex-col gap-1 text-sm">
          {t('inventory.edit.parent')}
          <select
            value={parent}
            onChange={(event) => setParent(event.target.value)}
            className={field}
            data-testid="group-parent"
          >
            <option value="">{t('inventory.edit.topLevel')}</option>
            {others.map((group) => (
              <option key={group} value={group}>
                {group}
              </option>
            ))}
          </select>
        </label>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={close}>
          {t('inventory.edit.cancel')}
        </Button>
        <Button type="submit" disabled={!valid && op !== 'move'} data-testid="group-submit">
          {t('inventory.edit.review')}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** The form for a host or a group; the review of the change follows in its own dialog. */
export function InventoryFormDialog({ model }: { model: InventoryModel }) {
  const form = useInventoryStore((state) => state.form)
  const review = useInventoryStore((state) => state.review)
  const close = useInventoryStore((state) => state.closeForm)
  return (
    <Dialog
      open={form !== undefined && review === undefined}
      onOpenChange={(open) => !open && close()}
    >
      <DialogContent data-testid="inventory-form">
        {form?.kind === 'host' && <HostForm model={model} host={form.host} />}
        {form?.kind === 'group' && <GroupForm model={model} op={form.op} name={form.name} />}
      </DialogContent>
    </Dialog>
  )
}

/** What a change would do to the files, shown as a diff, and the button that writes it. */
export function ReviewDialog() {
  const { t } = useTranslation()
  const review = useInventoryStore((state) => state.review)
  const cancel = useInventoryStore((state) => state.cancelReview)
  const confirm = useInventoryStore((state) => state.confirm)
  const preview = review?.preview
  const files = preview?.status === 'ok' ? preview.files : []

  return (
    <Dialog open={review !== undefined} onOpenChange={(open) => !open && cancel()}>
      <DialogContent data-testid="inventory-review" className="max-w-2xl">
        <DialogTitle className="font-display text-lg">{t('inventory.review.title')}</DialogTitle>
        <DialogDescription>{t('inventory.review.text')}</DialogDescription>
        {review && !preview && !review.error && <Busy label={t('inventory.loading')} />}
        {files.length === 0 && preview?.status === 'ok' && (
          <p className="text-sm text-muted-foreground" data-testid="review-nothing">
            {t('inventory.review.nothing')}
          </p>
        )}
        <div className="flex max-h-72 flex-col gap-3 overflow-auto">
          {files.map((file) => (
            <div key={file.path} data-testid={`diff-${file.path}`}>
              <p className="mb-1 font-mono text-xs">
                {file.path}{' '}
                {file.isNew && (
                  <span className="text-muted-foreground">({t('inventory.review.new')})</span>
                )}
              </p>
              <pre className="rounded-md bg-muted p-2 font-mono text-xs">
                {file.lines.map((line, index) =>
                  line === null ? (
                    <div key={index} className="text-muted-foreground">
                      …
                    </div>
                  ) : (
                    <div
                      key={index}
                      data-kind={line.kind}
                      className={cn(
                        'whitespace-pre',
                        line.kind === 'add' && 'bg-primary/15',
                        line.kind === 'del' && 'bg-destructive/15 line-through',
                      )}
                    >
                      {line.kind === 'add' ? '+ ' : line.kind === 'del' ? '- ' : '  '}
                      {line.text}
                    </div>
                  ),
                )}
              </pre>
            </div>
          ))}
        </div>
        {review?.error && (
          <p role="alert" className="text-sm text-destructive" data-testid="review-error">
            {review.error === 'failed' ? t('inventory.review.failed') : review.error}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={cancel}>
            {t('inventory.edit.back')}
          </Button>
          <Button
            onClick={() => void confirm()}
            disabled={!review || preview?.status !== 'ok' || files.length === 0 || review.applying}
            data-testid="review-confirm"
          >
            {t('inventory.review.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
