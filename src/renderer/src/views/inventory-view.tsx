import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CircleCheck,
  CircleX,
  FolderPlus,
  Lock,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Server,
  SquareTerminal,
  Square,
  Trash2,
  TriangleAlert,
  Users,
} from 'lucide-react'
import { isEncryptedValue, type InventoryModel } from '@shared/inventory'
import { HostTable } from '@renderer/components/inventory/host-table'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { InventoryFormDialog, ReviewDialog } from '@renderer/components/inventory/edit-dialogs'
import {
  EnvironmentBadge,
  EnvironmentDot,
} from '@renderer/components/environments/environment-badge'
import { useHostEnvironments } from '@renderer/hooks/use-environments'
import { SystemInfo } from '@renderer/components/inventory/system-info'
import { useOpenTerminal } from '@renderer/hooks/use-open-terminal'
import type { ConnectionResult } from '@shared/terminal'
import { cn } from '@renderer/lib/utils'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { useVaultStore } from '@renderer/stores/vault-store'

const CONNECTION_KEYS = ['ansible_host', 'ansible_user', 'ansible_port', 'ansible_connection']

function valueText(value: unknown): string {
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? '')
}

function VarValue({ value }: { value: unknown }) {
  const { t } = useTranslation()
  if (isEncryptedValue(value)) {
    return (
      <span
        className="inline-flex items-center gap-1 text-muted-foreground"
        data-testid="var-encrypted"
      >
        <Lock className="size-3" aria-hidden />
        {t('inventory.encrypted')}
      </span>
    )
  }
  return <span className="font-mono break-all">{valueText(value)}</span>
}

function VarTable({ vars }: { vars: Record<string, unknown> }) {
  const entries = Object.entries(vars).sort(([a], [b]) => a.localeCompare(b))
  if (entries.length === 0) return null
  return (
    <dl className="grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-4 gap-y-1 text-xs">
      {entries.map(([key, value]) => (
        <div key={key} className="contents">
          <dt className="font-mono text-muted-foreground">{key}</dt>
          <dd>
            <VarValue value={value} />
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** Only YAML inventories (a file, or a folder with a hosts.yml) can be changed through the forms. */
function isEditable(source: string | undefined): boolean {
  if (!source) return false
  const last = source.split('/').pop() ?? ''
  return !last.includes('.') || /\.ya?ml$/i.test(last)
}

/** The last connection test of a host: the result, what it probably means, and Ansible's own words. */
function TestResult({ host }: { host: string }) {
  const { t } = useTranslation()
  const result = useInventoryStore((state) => state.tests[host])
  if (!result) return null
  if (result.outcome === 'reachable') {
    return (
      <p
        className="flex items-center gap-2 text-sm"
        data-testid="test-result"
        data-outcome="reachable"
      >
        <CircleCheck className="size-4 text-primary" aria-hidden />
        {t('inventory.test.reachable')}
      </p>
    )
  }
  return (
    <div
      className="flex flex-col gap-1 text-sm"
      data-testid="test-result"
      data-outcome="failed"
      data-reason={result.reason}
    >
      <p className="flex items-center gap-2 font-medium">
        <CircleX className="size-4 text-destructive" aria-hidden />
        {t(`inventory.test.reason.${result.reason}`)}
      </p>
      <p>{t(`inventory.test.hint.${result.reason}`)}</p>
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">
          {t('inventory.test.original')}
        </summary>
        <pre
          className="mt-1 max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap"
          data-testid="test-original"
        >
          {result.message}
        </pre>
      </details>
    </div>
  )
}

/** How Playwerk would connect over SSH, and where each value comes from. */
function SshConnection({ host }: { host: string }) {
  const { t } = useTranslation()
  const source = useInventoryStore((state) => state.source)
  const [result, setResult] = useState<{ host: string; value: ConnectionResult } | undefined>()
  useEffect(() => {
    let current = true
    void window.playwerk.terminal.connection({ host, ...(source && { source }) }).then((reply) => {
      if (current && reply.ok) setResult({ host, value: reply.value })
    })
    return () => {
      current = false
    }
  }, [host, source])
  const value = result?.host === host ? result.value : undefined
  if (value?.status !== 'ok') return null
  const c = value.connection
  const rows: [string, string, string][] = [
    [t('terminal.ssh.address'), `${c.host}:${c.port}`, t(`terminal.ssh.origin.${c.origin.host}`)],
    [t('terminal.ssh.user'), c.user, t(`terminal.ssh.origin.${c.origin.user}`)],
    ...(c.identityFiles.length
      ? ([
          [
            t('terminal.ssh.key'),
            c.identityFiles.join(', '),
            t(`terminal.ssh.origin.${c.origin.identityFiles}`),
          ],
        ] as [string, string, string][])
      : []),
    ...(c.proxyJump.length
      ? ([
          [
            t('terminal.ssh.jump'),
            c.proxyJump.join(' → '),
            t(`terminal.ssh.origin.${c.origin.proxyJump}`),
          ],
        ] as [string, string, string][])
      : []),
  ]
  return (
    <section data-testid="ssh-connection">
      <h3 className="mb-1 text-sm font-medium">{t('terminal.ssh.title')}</h3>
      <dl className="grid grid-cols-[auto_1fr_auto] gap-x-3 gap-y-0.5 text-sm">
        {rows.map(([label, text, origin]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-mono">{text}</dd>
            <dd className="text-xs text-muted-foreground">{origin}</dd>
          </div>
        ))}
      </dl>
      {c.hasPassword && (
        <p className="text-xs text-muted-foreground">{t('terminal.ssh.password')}</p>
      )}
      {c.unsupported.length > 0 && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          {t('terminal.ssh.unsupported', { args: c.unsupported.join(' ') })}
        </p>
      )}
    </section>
  )
}

function Detail({ model }: { model: InventoryModel }) {
  const { t } = useTranslation()
  const environments = useHostEnvironments()
  const selection = useInventoryStore((state) => state.selection)
  const source = useInventoryStore((state) => state.source)
  const openForm = useInventoryStore((state) => state.openForm)
  const propose = useInventoryStore((state) => state.propose)
  const testing = useInventoryStore((state) => state.testing)
  const testConnection = useInventoryStore((state) => state.testConnection)
  const editable = isEditable(source)
  const openTerminal = useOpenTerminal()

  if (!selection) {
    return <p className="p-4 text-sm text-muted-foreground">{t('inventory.pick')}</p>
  }
  if (selection.kind === 'host') {
    const host = model.hosts[selection.name]
    if (!host) return null
    const connection = {
      ansible_host: host.vars['ansible_host'] ?? host.name,
      ...Object.fromEntries(
        CONNECTION_KEYS.slice(1)
          .filter((key) => key in host.vars)
          .map((key) => [key, host.vars[key]]),
      ),
    }
    const others = Object.fromEntries(
      Object.entries(host.vars).filter(([key]) => !CONNECTION_KEYS.includes(key)),
    )
    return (
      <div className="flex flex-col gap-4 p-4" data-testid="inventory-detail">
        <div className="flex items-center gap-2">
          <h2 className="mr-auto font-display text-lg">{host.name}</h2>
          <Button
            size="sm"
            variant="outline"
            onClick={() => openTerminal(host.name)}
            data-testid="open-terminal"
          >
            <SquareTerminal aria-hidden />
            {t('terminal.open')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={testing !== undefined}
            onClick={() => testConnection(host.name)}
            data-testid="test-host"
          >
            <Plug aria-hidden />
            {t('inventory.test.run')}
          </Button>
          {editable && (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => openForm({ kind: 'host', host: host.name })}
                data-testid="host-edit"
              >
                <Pencil aria-hidden />
                {t('inventory.edit.edit')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void propose({ type: 'removeHost', name: host.name })}
                data-testid="host-remove"
              >
                <Trash2 aria-hidden />
                {t('inventory.edit.remove')}
              </Button>
            </>
          )}
        </div>
        <EnvironmentBadge value={environments[host.name]} />
        <TestResult host={host.name} />
        <section>
          <h3 className="mb-1 text-sm font-medium">{t('inventory.connection')}</h3>
          <div data-testid="inventory-connection">
            <VarTable vars={connection} />
          </div>
        </section>
        <SshConnection host={host.name} />
        <SystemInfo host={host.name} />
        <section>
          <h3 className="mb-1 text-sm font-medium">{t('inventory.groups')}</h3>
          <p className="text-sm">{host.groups.join(', ') || t('inventory.noGroups')}</p>
        </section>
        <section>
          <h3 className="mb-1 text-sm font-medium">{t('inventory.variables')}</h3>
          <VarTable vars={others} />
        </section>
      </div>
    )
  }
  const group = model.groups[selection.name]
  if (!group) return null
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="inventory-detail">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-display text-lg">{group.name}</h2>
        <Button
          size="sm"
          variant="outline"
          disabled={testing !== undefined}
          onClick={() => testConnection(group.name)}
          data-testid="test-group"
        >
          <Plug aria-hidden />
          {t('inventory.test.runGroup')}
        </Button>
        {editable && group.name !== 'all' && (
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => openForm({ kind: 'group', op: 'rename', name: group.name })}
              data-testid="group-rename"
            >
              {t('inventory.edit.group.rename')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => openForm({ kind: 'group', op: 'move', name: group.name })}
              data-testid="group-move"
            >
              {t('inventory.edit.group.move')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void propose({ type: 'removeGroup', name: group.name })}
              data-testid="group-remove"
            >
              <Trash2 aria-hidden />
              {t('inventory.edit.remove')}
            </Button>
          </>
        )}
      </div>
      <p className="text-sm">
        {t('inventory.groupSummary', {
          hosts: group.hosts.length,
          children: group.children.length,
        })}
      </p>
      {group.children.length > 0 && <p className="text-sm">{group.children.join(', ')}</p>}
      <section>
        <h3 className="mb-1 text-sm font-medium">{t('inventory.variables')}</h3>
        <VarTable vars={group.vars} />
      </section>
    </div>
  )
}

function HostEnvironmentDot({ host }: { host: string }) {
  const environments = useHostEnvironments()
  return <EnvironmentDot host={host} value={environments[host]} />
}

function TestDot({ host }: { host: string }) {
  const { t } = useTranslation()
  const result = useInventoryStore((state) => state.tests[host])
  if (!result) return null
  const ok = result.outcome === 'reachable'
  const Icon = ok ? CircleCheck : CircleX
  return (
    <Icon
      className={cn('ml-auto size-3.5', ok ? 'text-success' : 'text-destructive')}
      aria-label={t(ok ? 'inventory.test.reachable' : 'inventory.test.failedShort')}
      data-testid={`test-dot-${host}`}
      data-outcome={result.outcome}
    />
  )
}

function GroupNode({
  model,
  name,
  match,
  trail,
}: {
  model: InventoryModel
  name: string
  match: (host: string) => boolean
  trail: string[]
}) {
  const { t } = useTranslation()
  const selection = useInventoryStore((state) => state.selection)
  const select = useInventoryStore((state) => state.select)
  const group = model.groups[name]
  if (!group || trail.includes(name)) return null
  const hosts = group.hosts.filter(match)
  const children = group.children.filter((child) => hasMatch(model, child, match, [...trail, name]))
  if (hosts.length === 0 && children.length === 0) return null

  const groupSelected = selection?.kind === 'group' && selection.name === name
  return (
    <li role="treeitem" aria-expanded="true" aria-selected={groupSelected}>
      <button
        type="button"
        onClick={() => select({ kind: 'group', name })}
        data-testid={`inv-group-${name}`}
        className={cn(
          'flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-sm font-medium outline-none hover:bg-accent/50 focus-visible:ring-[2px] focus-visible:ring-ring/60',
          groupSelected && 'bg-accent',
        )}
      >
        <Users className="size-3.5 text-muted-foreground" aria-hidden />
        {name}
        <span className="ml-auto text-xs text-muted-foreground">{group.hosts.length}</span>
      </button>
      <ul role="group" className="ml-4 border-l pl-2">
        {children.map((child) => (
          <GroupNode
            key={child}
            model={model}
            name={child}
            match={match}
            trail={[...trail, name]}
          />
        ))}
        {hosts.map((host) => {
          const selected = selection?.kind === 'host' && selection.name === host
          return (
            <li key={host} role="treeitem" aria-selected={selected}>
              <button
                type="button"
                onClick={() => select({ kind: 'host', name: host })}
                data-testid={`inv-host-${name}-${host}`}
                aria-label={t('inventory.hostIn', { host, group: name })}
                className={cn(
                  'flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-sm outline-none hover:bg-accent/50 focus-visible:ring-[2px] focus-visible:ring-ring/60',
                  selected && 'bg-accent',
                )}
              >
                <Server className="size-3.5 text-muted-foreground" aria-hidden />
                {host}
                <span className="ml-auto flex items-center gap-1.5">
                  <HostEnvironmentDot host={host} />
                  <TestDot host={host} />
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </li>
  )
}

function hasMatch(
  model: InventoryModel,
  name: string,
  match: (host: string) => boolean,
  trail: string[],
): boolean {
  const group = model.groups[name]
  if (!group || trail.includes(name)) return false
  return (
    group.hosts.some(match) ||
    group.children.some((child) => hasMatch(model, child, match, [...trail, name]))
  )
}

function Tree({ model }: { model: InventoryModel }) {
  const { t } = useTranslation()
  const search = useInventoryStore((state) => state.search)
    .trim()
    .toLowerCase()
  const match = useMemo(
    () => (host: string) => search === '' || host.toLowerCase().includes(search),
    [search],
  )
  const roots = model.roots.filter((root) => hasMatch(model, root, match, []))
  // Hosts that are in no group show on their own.
  const loose = Object.keys(model.hosts).filter(
    (host) => model.hosts[host]!.groups.length === 0 && match(host),
  )

  if (Object.keys(model.hosts).length === 0) {
    return <p className="p-3 text-sm text-muted-foreground">{t('inventory.empty')}</p>
  }
  if (roots.length === 0 && loose.length === 0) {
    return (
      <p className="p-3 text-sm text-muted-foreground" data-testid="inventory-no-match">
        {t('inventory.noMatch')}
      </p>
    )
  }
  return (
    <ul role="tree" aria-label={t('inventory.tree')} className="flex flex-col gap-1 p-2">
      {roots.map((root) => (
        <GroupNode key={root} model={model} name={root} match={match} trail={[]} />
      ))}
      {loose.map((host) => (
        <LooseHost key={host} host={host} />
      ))}
    </ul>
  )
}

function LooseHost({ host }: { host: string }) {
  const select = useInventoryStore((state) => state.select)
  return (
    <li role="treeitem" aria-selected={false}>
      <button
        type="button"
        onClick={() => select({ kind: 'host', name: host })}
        data-testid={`inv-host--${host}`}
        className="flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-sm hover:bg-accent/50"
      >
        <Server className="size-3.5 text-muted-foreground" aria-hidden />
        {host}
      </button>
    </li>
  )
}

function Problem({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 p-4 text-sm" role="alert">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      <div className="flex flex-col gap-2">{children}</div>
    </div>
  )
}

/** What a connection test says besides the results of the hosts. */
function TestNote() {
  const { t } = useTranslation()
  const note = useInventoryStore((state) => state.testNote)
  const testing = useInventoryStore((state) => state.testing)
  if (testing) {
    return (
      <p
        className="border-b px-3 py-1.5 text-xs text-muted-foreground"
        role="status"
        data-testid="test-running"
      >
        {t('inventory.test.running', { pattern: testing.pattern })}
      </p>
    )
  }
  if (!note) return null
  const text =
    note === 'no-match'
      ? t('inventory.test.noMatch')
      : note === 'no-ansible'
        ? t('inventory.noAnsible')
        : note === 'failed'
          ? t('inventory.test.failed')
          : note.message
  return (
    <p
      className="border-b px-3 py-1.5 text-xs text-destructive"
      role="alert"
      data-testid="test-note"
    >
      {text}
    </p>
  )
}

/** An inventory that is not YAML is only read; the way to change it is to convert it, as a separate, confirmed step. */
function ReadOnlyNotice() {
  const { t } = useTranslation()
  const source = useInventoryStore((state) => state.source)
  const converted = useInventoryStore((state) => state.converted)
  const convert = useInventoryStore((state) => state.convert)
  const dismiss = useInventoryStore((state) => state.dismissConverted)

  if (converted) {
    return (
      <div
        className="flex items-center gap-3 border-b bg-accent px-3 py-2 text-sm"
        role="status"
        data-testid="inventory-converted"
      >
        <span className="mr-auto">
          {'path' in converted
            ? t('inventory.convert.done', { path: converted.path })
            : t('inventory.convert.failed')}
        </span>
        <Button size="sm" variant="ghost" onClick={dismiss}>
          {t('inventory.convert.ok')}
        </Button>
      </div>
    )
  }
  if (!source || isEditable(source)) return null
  return (
    <div
      className="flex flex-wrap items-center gap-3 border-b bg-accent px-3 py-2 text-sm"
      data-testid="inventory-readonly"
    >
      <span className="mr-auto">{t('inventory.convert.readOnly')}</span>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          if (window.confirm(t('inventory.convert.confirm', { source }))) void convert()
        }}
        data-testid="inventory-convert"
      >
        {t('inventory.convert.button')}
      </Button>
    </div>
  )
}

function Body() {
  const { t } = useTranslation()
  const result = useInventoryStore((state) => state.result)
  const failed = useInventoryStore((state) => state.failed)
  const loading = useInventoryStore((state) => state.loading)
  const sources = useInventoryStore((state) => state.sources)
  const vaultIds = useVaultStore((state) => state.status?.ids)
  const ask = useVaultStore((state) => state.ask)
  const layout = useInventoryStore((state) => state.layout)
  const openFile = useEditorStore((state) => state.openFile)
  const setSection = useNavigationStore((state) => state.setSection)

  if (failed) return <Problem>{t('inventory.failed')}</Problem>
  if (sources.length === 0 && !result) {
    return (
      <p className="p-4 text-sm text-muted-foreground">
        {loading ? t('inventory.loading') : t('inventory.none')}
      </p>
    )
  }
  if (!result)
    return (
      <Busy
        label={t('inventory.loading')}
        className="p-4 text-muted-foreground"
        testId="inventory-loading"
      />
    )

  switch (result.status) {
    case 'no-ansible':
      return <Problem>{t('inventory.noAnsible')}</Problem>
    case 'vault-locked': {
      const target = vaultIds?.find((id) => !id.unlocked) ?? vaultIds?.[0]
      return (
        <Problem>
          <p data-testid="inventory-vault-locked">{t('inventory.vaultLocked')}</p>
          <Button
            size="sm"
            onClick={() => ask(target?.id ?? 'default')}
            className="self-start"
            data-testid="inventory-unlock"
          >
            {t('editor.unlockButton')}
          </Button>
        </Problem>
      )
    }
    case 'error':
      return (
        <Problem>
          <p data-testid="inventory-error">{result.message}</p>
          {result.file && (
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              onClick={() => {
                setSection('editor')
                void openFile(result.file!, { line: result.line ?? 1 })
              }}
            >
              {t('inventory.openFile', { file: result.file, line: result.line ?? 1 })}
            </Button>
          )}
        </Problem>
      )
    case 'ok':
      return (
        <>
          <ReadOnlyNotice />
          <InventoryFormDialog model={result.model} />
          <ReviewDialog />
          <div
            className={cn(
              'grid min-h-0 flex-1',
              layout === 'list'
                ? 'grid-cols-[minmax(24rem,1.4fr)_1fr]'
                : 'grid-cols-[minmax(14rem,20rem)_1fr]',
            )}
          >
            <div className="min-h-0 overflow-auto border-r" data-testid="inventory-tree">
              {layout === 'list' ? (
                <HostTable model={result.model} />
              ) : (
                <Tree model={result.model} />
              )}
            </div>
            <div className="min-h-0 overflow-auto">
              <Detail model={result.model} />
            </div>
          </div>
        </>
      )
  }
}

/** The Inventory area: the project's groups and hosts as Ansible reports them. */
export function InventoryView() {
  const { t } = useTranslation()
  const project = useProjectStore((state) => state.project)
  const path = project?.path
  const sources = useInventoryStore((state) => state.sources)
  const source = useInventoryStore((state) => state.source)
  const search = useInventoryStore((state) => state.search)
  const loading = useInventoryStore((state) => state.loading)
  const testing = useInventoryStore((state) => state.testing)
  const testConnection = useInventoryStore((state) => state.testConnection)
  const cancelTest = useInventoryStore((state) => state.cancelTest)
  const layout = useInventoryStore((state) => state.layout)
  const { init, choose, reload, setSearch, begin, openForm, setLayout } =
    useInventoryStore.getState()

  // Look again for inventories whenever the project changes, and when the window gets the focus
  // back (files may have changed in another program).
  useEffect(() => {
    if (!path) return
    begin(path)
    void init()
    const onFocus = () => void useInventoryStore.getState().reload()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [path, init, begin])

  if (!project) {
    return (
      <section className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground">
        {t('inventory.noProject')}
      </section>
    )
  }

  return (
    <section className="flex h-full min-w-0 flex-col" aria-label={t('nav.inventory')}>
      <div className="flex flex-wrap items-center gap-2.5 border-b bg-card px-5 py-3">
        <h1 className="sr-only">{t('nav.inventory')}</h1>
        <label className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('inventory.search')}
            aria-label={t('inventory.search')}
            className="w-60 rounded-md border bg-background py-1.5 pr-2.5 pl-8 text-[13px] outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60"
            data-testid="inventory-search"
          />
        </label>
        {sources.length > 0 && (
          <select
            value={source ?? ''}
            onChange={(event) => void choose(event.target.value)}
            aria-label={t('inventory.source')}
            className="rounded-md border bg-background px-2 py-1.5 text-[13px]"
            data-testid="inventory-source"
          >
            {sources.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
        )}
        <div
          role="group"
          aria-label={t('inventory.layout.label')}
          className="flex overflow-hidden rounded-md border text-[13px]"
        >
          {(['tree', 'list'] as const).map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={layout === id}
              onClick={() => setLayout(id)}
              data-testid={`inventory-layout-${id}`}
              className={cn(
                'px-2.5 py-1.5 outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60',
                layout === id
                  ? 'bg-accent font-medium'
                  : 'text-muted-foreground hover:bg-accent/40',
              )}
            >
              {t(`inventory.layout.${id}`)}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        {isEditable(source) && sources.length > 0 && (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => openForm({ kind: 'host' })}
              data-testid="host-add"
            >
              <Plus aria-hidden />
              {t('inventory.edit.addHost')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => openForm({ kind: 'group', op: 'add' })}
              data-testid="group-add"
            >
              <FolderPlus aria-hidden />
              {t('inventory.edit.addGroup')}
            </Button>
          </>
        )}
        {testing ? (
          <Button variant="outline" size="sm" onClick={cancelTest} data-testid="test-cancel">
            <Square aria-hidden />
            {t('inventory.test.cancel')}
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => testConnection('all')}
            disabled={!source}
            data-testid="test-all"
          >
            <Plug aria-hidden />
            {t('inventory.test.all')}
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={() => void reload()}
          disabled={!source || loading}
          data-testid="inventory-reload"
        >
          <RefreshCw className={loading ? 'animate-spin' : undefined} aria-hidden />
          {t('inventory.reload')}
        </Button>
      </div>
      <TestNote />
      <Body />
    </section>
  )
}
