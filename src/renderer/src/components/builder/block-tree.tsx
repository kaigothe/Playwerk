import { Fragment, useEffect, useState, type DragEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ChevronDown,
  ChevronRight,
  CircleAlert,
  FileQuestion,
  ListChecks,
  Boxes,
  Package,
  Play,
  Shapes,
  Zap,
} from 'lucide-react'
import type { EditorDiagnostic } from '@shared/lsp'
import type { Block, BlockType } from '@shared/blocks/model'
import type { Target } from '@shared/blocks/operations'
import { cn } from '@renderer/lib/utils'
import { loadRoleInfo, type RoleInfo } from '@renderer/lib/role-info'
import { useProjectStore } from '@renderer/stores/project-store'

import { BLOCK_MIME, MODULE_MIME, ROLE_MIME, SNIPPET_MIME, visibleBlocks } from './dnd'

const ICON: Record<BlockType, typeof Play> = {
  play: Play,
  task: ListChecks,
  block: Shapes,
  handler: Zap,
  include: Package,
  role: Boxes,
  raw: FileQuestion,
}

const SECTION_LABEL = {
  pre_tasks: 'builder.section.pre_tasks',
  roles: 'builder.section.roles',
  tasks: 'builder.section.tasks',
  post_tasks: 'builder.section.post_tasks',
  handlers: 'builder.section.handlers',
  block: 'builder.section.block',
  rescue: 'builder.section.rescue',
  always: 'builder.section.always',
} as const

export interface TreeActions {
  select: (id: string) => void
  /** Moves a block (by its path) to a place. */
  move: (from: Block['path'], target: Target) => void
  /** Puts a module from the palette there. */
  insertModule: (name: string, target: Target) => void
  /** Puts a snippet (by its id) there. */
  insertSnippet: (id: string, target: Target) => void
  /** Puts a role of the project there. */
  insertRole: (name: string, target: Target) => void
  remove: (block: Block) => void
}

/** A thin place between two blocks where something can be dropped. */
function DropZone({
  target,
  actions,
  label,
}: {
  target: Target
  actions: TreeActions
  label: string
}) {
  const [over, setOver] = useState(false)
  // Roles go into the list of roles and only roles go there; a block (moved) is decided on drop.
  const inRoles = target.section === 'roles'
  const accepts = (event: DragEvent) =>
    event.dataTransfer.types.includes(BLOCK_MIME) ||
    (inRoles
      ? event.dataTransfer.types.includes(ROLE_MIME)
      : event.dataTransfer.types.includes(MODULE_MIME) ||
        event.dataTransfer.types.includes(SNIPPET_MIME))
  return (
    <div
      aria-hidden
      data-testid="drop-zone"
      data-label={label}
      className={cn('h-2 rounded transition-colors', over ? 'bg-primary/60' : 'bg-transparent')}
      onDragOver={(event) => {
        if (!accepts(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = event.dataTransfer.types.includes(BLOCK_MIME)
          ? 'move'
          : 'copy'
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false)
        const block = event.dataTransfer.getData(BLOCK_MIME)
        const module = event.dataTransfer.getData(MODULE_MIME)
        const snippet = event.dataTransfer.getData(SNIPPET_MIME)
        const role = event.dataTransfer.getData(ROLE_MIME)
        if (!block && !module && !snippet && !role) return
        event.preventDefault()
        if (block) actions.move(JSON.parse(block) as Block['path'], target)
        else if (role) actions.insertRole(role, target)
        else if (snippet) actions.insertSnippet(snippet, target)
        else actions.insertModule(module, target)
      }}
    />
  )
}

const chip = 'shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground'

/** What a role holds, read from its files in the project (after the row is drawn). */
function RoleCounts({ name }: { name: string }) {
  const { t } = useTranslation()
  const project = useProjectStore((state) => state.project?.path)
  const [info, setInfo] = useState<RoleInfo>()
  useEffect(() => {
    if (!project) return
    let current = true
    void loadRoleInfo(project, name).then((loaded) => current && setInfo(loaded))
    return () => {
      current = false
    }
  }, [project, name])
  if (!info || info.tasks + info.handlers === 0) return null
  return (
    <span className="truncate text-xs text-muted-foreground" data-testid="role-counts">
      {t('builder.role.holds', { tasks: info.tasks, handlers: info.handlers })}
    </span>
  )
}

/** The facts of a play or a role that the card shows next to its title. */
function Chips({ block }: { block: Block }) {
  if (block.type === 'play') {
    return (
      <>
        {block.hosts && <span className={chip}>hosts: {block.hosts}</span>}
        {block.become !== undefined && <span className={chip}>become: {String(block.become)}</span>}
      </>
    )
  }
  if (block.type === 'role') {
    const shown = (block.variables ?? []).slice(0, 2)
    const more = (block.variables?.length ?? 0) - shown.length
    return (
      <>
        <RoleCounts name={block.name ?? ''} />
        {shown.map(([name, value]) => (
          <span
            key={name}
            className={cn(chip, 'text-amber-600 dark:text-amber-400')}
            data-testid="role-chip"
          >
            {name}: {value}
          </span>
        ))}
        {more > 0 && <span className={chip}>+{more}</span>}
        {block.when !== undefined && (
          <span className={cn(chip, 'text-amber-600 dark:text-amber-400')}>when: {block.when}</span>
        )}
      </>
    )
  }
  return null
}

function BlockRow({
  block,
  siblings,
  index,
  parentTarget,
  selectedId,
  collapsed,
  toggle,
  diagnostics,
  actions,
  visible,
  level,
}: {
  block: Block
  siblings: Block[]
  index: number
  parentTarget: Pick<Target, 'parent' | 'section'>
  selectedId: string | undefined
  collapsed: Set<string>
  toggle: (id: string) => void
  diagnostics: EditorDiagnostic[]
  actions: TreeActions
  visible: Block[]
  level: number
}) {
  const { t } = useTranslation()
  const Icon = ICON[block.type]
  const selected = block.id === selectedId
  const open = !collapsed.has(block.id)
  const own = diagnostics.filter(
    (diagnostic) => diagnostic.line >= block.startLine && diagnostic.line <= block.endLine,
  )
  const hasChildren = block.sections.length > 0

  const onKeyDown = (event: KeyboardEvent) => {
    const at = visible.findIndex((other) => other.id === block.id)
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault()
      // One place up or down in the list; the index counts the list as it is before the move.
      if (event.key === 'ArrowUp' && index > 0)
        actions.move(block.path, { ...parentTarget, index: index - 1 })
      if (event.key === 'ArrowDown' && index < siblings.length - 1)
        actions.move(block.path, { ...parentTarget, index: index + 2 })
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = visible[at + (event.key === 'ArrowDown' ? 1 : -1)]
      if (next) {
        actions.select(next.id)
        document.querySelector<HTMLElement>(`[data-block-id="${next.id}"]`)?.focus()
      }
    } else if (event.key === 'ArrowRight' && hasChildren && !open) toggle(block.id)
    else if (event.key === 'ArrowLeft' && hasChildren && open) toggle(block.id)
    else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      actions.remove(block)
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      actions.select(block.id)
    }
  }

  const title =
    block.name ??
    (block.type === 'raw' ? t('builder.raw') : (block.module ?? t(`builder.type.${block.type}`)))

  return (
    <li role="none" data-testid="block-item">
      <div
        role="treeitem"
        tabIndex={selected ? 0 : -1}
        aria-level={level}
        aria-selected={selected}
        aria-expanded={hasChildren ? open : undefined}
        data-block-id={block.id}
        data-testid="block-row"
        data-type={block.type}
        data-name={block.name ?? ''}
        draggable
        onDragStart={(event) => {
          event.dataTransfer.setData(BLOCK_MIME, JSON.stringify(block.path))
          event.dataTransfer.effectAllowed = 'move'
        }}
        onClick={() => actions.select(block.id)}
        onKeyDown={onKeyDown}
        className={cn(
          'flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 text-sm outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60',
          selected ? 'border-primary bg-accent' : 'border-transparent hover:bg-accent/50',
          block.type === 'raw' && 'border-dashed bg-muted/40 text-muted-foreground italic',
          block.type === 'handler' && 'border-l-2 border-l-amber-500',
          block.type === 'task' && 'border-l-2 border-l-violet-500/70',
          block.type === 'role' && 'border-l-2 border-l-teal-500',
          block.type === 'block' && 'border-l-2 border-l-amber-600/70',
        )}
      >
        {hasChildren ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label={t(open ? 'builder.collapse' : 'builder.expand')}
            onClick={(event) => {
              event.stopPropagation()
              toggle(block.id)
            }}
            className="rounded p-0.5 hover:bg-accent"
            data-testid="block-toggle"
          >
            {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </button>
        ) : (
          <span className="w-5" />
        )}
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate" data-testid="block-title">
          {title}
        </span>
        {block.module && block.name && (
          <span className="truncate font-mono text-xs text-muted-foreground">{block.module}</span>
        )}
        <Chips block={block} />
        {block.type === 'raw' && block.rawReason && (
          <span className="text-xs">({block.rawReason})</span>
        )}
        {own.length > 0 && (
          <span
            className="ml-auto flex items-center gap-1 text-xs text-destructive"
            title={own.map((diagnostic) => diagnostic.message).join('\n')}
            data-testid="block-diagnostics"
          >
            <CircleAlert className="size-3.5" aria-hidden />
            {own.length}
          </span>
        )}
        <span className={cn('text-xs text-muted-foreground', own.length === 0 && 'ml-auto')}>
          {block.itemLine}
        </span>
      </div>
      {hasChildren && open && (
        <div className="ml-5 border-l pl-2">
          {block.sections.map((section) => (
            <Section
              key={section.key}
              owner={block}
              sectionKey={section.key}
              blocks={section.blocks}
              {...{
                selectedId,
                collapsed,
                toggle,
                diagnostics,
                actions,
                visible,
                level: level + 1,
              }}
            />
          ))}
        </div>
      )}
    </li>
  )
}

function Section({
  owner,
  sectionKey,
  blocks,
  selectedId,
  collapsed,
  toggle,
  diagnostics,
  actions,
  visible,
  level,
}: {
  owner: Block | undefined
  sectionKey: string | undefined
  blocks: Block[]
  selectedId: string | undefined
  collapsed: Set<string>
  toggle: (id: string) => void
  diagnostics: EditorDiagnostic[]
  actions: TreeActions
  visible: Block[]
  level: number
}) {
  const { t } = useTranslation()
  const parentTarget: Pick<Target, 'parent' | 'section'> = owner
    ? { parent: owner.path, section: sectionKey! }
    : {}
  return (
    <div data-testid="block-section" data-section={sectionKey ?? 'top'}>
      {sectionKey && (
        <p className="pt-2 pb-0.5 text-xs font-medium text-muted-foreground uppercase">
          {t(SECTION_LABEL[sectionKey as keyof typeof SECTION_LABEL] ?? 'builder.section.tasks')}
        </p>
      )}
      <ul role={owner ? 'group' : 'tree'} aria-label={owner ? undefined : t('builder.tree')}>
        <li role="none">
          <DropZone target={{ ...parentTarget, index: 0 }} actions={actions} label="0" />
        </li>
        {blocks.map((block, index) => (
          <Fragment key={block.id}>
            <BlockRow
              block={block}
              siblings={blocks}
              index={index}
              parentTarget={parentTarget}
              {...{ selectedId, collapsed, toggle, diagnostics, actions, visible, level }}
            />
            <li role="none">
              <DropZone
                target={{ ...parentTarget, index: index + 1 }}
                actions={actions}
                label={String(index + 1)}
              />
            </li>
          </Fragment>
        ))}
      </ul>
    </div>
  )
}

export function BlockTree({
  blocks,
  selectedId,
  diagnostics,
  actions,
}: {
  blocks: Block[]
  selectedId: string | undefined
  diagnostics: EditorDiagnostic[]
  actions: TreeActions
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const toggle = (id: string) =>
    setCollapsed((previous) => {
      const next = new Set(previous)
      if (!next.delete(id)) next.add(id)
      return next
    })
  return (
    <Section
      owner={undefined}
      sectionKey={undefined}
      blocks={blocks}
      visible={visibleBlocks(blocks, collapsed)}
      level={1}
      {...{ selectedId, collapsed, toggle, diagnostics, actions }}
    />
  )
}
