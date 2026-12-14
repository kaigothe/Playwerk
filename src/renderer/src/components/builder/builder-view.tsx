import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Layers, Plus, Trash2 } from 'lucide-react'
import { applyField, type FormField } from '@shared/blocks/form'
import { findBlock, flatBlocks, parseBlocks, reconcile, type Block } from '@shared/blocks/model'
import {
  deleteBlock,
  insertBlock,
  moveBlock,
  wrapInBlock,
  type OperationResult,
  type Target,
} from '@shared/blocks/operations'
import type { Snippet } from '@shared/snippet'
import { exampleTask } from '@shared/task-insert'
import { setRoleTags, setRoleValue } from '@shared/blocks/role'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/utils'
import { useBuilderStore } from '@renderer/stores/builder-store'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useLspStore } from '@renderer/stores/lsp-store'
import { useSnippetStore } from '@renderer/stores/snippet-store'
import { BlockTree, type TreeActions } from './block-tree'
import { ResizeHandle } from '@renderer/components/ui/resize-handle'
import { useResizableWidth } from '@renderer/hooks/use-resizable-width'
import { useSettingsStore } from '@renderer/stores/settings-store'
import {
  BUILDER_PALETTE_WIDTH_DEFAULT,
  BUILDER_PROPERTIES_WIDTH_DEFAULT,
  EXPLORER_WIDTH_DEFAULT,
  PANEL_WIDTH_MIN,
} from '@shared/project'
import { NameDialog, type NameAction } from '@renderer/components/explorer/name-dialog'
import { LiveYaml } from './live-yaml'
import { Palette, type ControlKind } from './palette'
import { PlayForm } from './play-form'
import { RoleForm } from './role-form'
import { TaskForm } from './task-form'

const DEBOUNCE_MS = 120
/** Below this width the flow and the side panel do not fit next to each other. */
const NARROW_PX = 760

/** Where the path of the block that is put at `target` will be. */
const pathOf = (target: Target): Block['path'] =>
  target.parent ? [...target.parent, target.section!, target.index] : [target.index]

/** A target whose index may be past the end ("at the end"), as the index of the last place there is. */
function clampTarget(text: string, target: Target): Target {
  const blocks = parseBlocks(text).blocks
  if (target.parent) {
    const owner = findAt(blocks, target.parent)
    const section = owner?.sections.find((candidate) => candidate.key === target.section)
    return { ...target, index: Math.min(target.index, section?.blocks.length ?? 0) }
  }
  return { ...target, index: Math.min(target.index, blocks.length) }
}

/** Markdown-free first line of a short description. */
const plain = (text: string): string => text.replace(/[`*_]/g, '').trim()

interface View {
  text: string
  blocks: Block[]
  /** The text is no valid YAML: the blocks are the last good ones. */
  error: string | undefined
}

/**
 * The building blocks of a YAML file: its plays, tasks and blocks as a tree, a palette of modules
 * to put in, and a form for the selected task. It reads the text of the editor and writes every
 * change back into the editor's text as one edit, so that the editor's undo covers it too.
 */
export function BuilderView({
  tabId,
  path,
  layout = 'side',
}: {
  tabId: string
  path: string
  /** `side`: flow with a side panel (in the editor). `area`: palette, flow and properties side by side, with the live YAML below (the Baukasten area). */
  layout?: 'side' | 'area'
}) {
  const { t } = useTranslation()
  const version = useEditorStore((state) => state.versions[tabId] ?? 0)
  const readText = useEditorStore((state) => state.readText)
  const applyText = useEditorStore((state) => state.applyText)
  const diagnostics = useLspStore((state) => state.diagnostics[path])
  const selectedId = useBuilderStore((state) => state.selectedId)
  const select = useBuilderStore((state) => state.select)
  const loadDoc = useBuilderStore((state) => state.loadDoc)
  const message = useBuilderStore((state) => state.message)
  const setMessage = useBuilderStore((state) => state.setMessage)
  const [view, setView] = useState<View>()
  const split = useEditorStore((state) => state.view === 'split')
  const revealLines = useEditorStore((state) => state.revealLines)
  const cursorLine = useEditorStore((state) => state.cursors[tabId]?.line)
  // With little room (a small window) the side panel goes below the flow, not next to it.
  // (The element is kept in state, not in a ref: it appears only once the text has been read.)
  const [frame, setFrame] = useState<HTMLDivElement | null>(null)
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const element = frame
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setNarrow(entry.contentRect.width < NARROW_PX)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [frame])
  const stacked = split || narrow
  const [side, setSide] = useState<'form' | 'palette'>('palette')
  const lastBlocks = useRef<Block[]>([])
  /** Where a block that was just added will be: it is selected as soon as the text is read again. */
  const pendingPath = useRef<Block['path'] | undefined>(undefined)

  /** Reads the text of the editor and takes it apart; the blocks keep their ids. */
  const load = useCallback(async () => {
    const text = await readText(tabId)
    if (text === undefined) return
    const parsed = parseBlocks(text)
    if (parsed.error) {
      setView({ text, blocks: lastBlocks.current, error: parsed.error })
      return
    }
    reconcile(lastBlocks.current, parsed.blocks)
    lastBlocks.current = parsed.blocks
    setView({ text, blocks: parsed.blocks, error: undefined })
    const wanted = pendingPath.current
    if (wanted) {
      pendingPath.current = undefined
      const found = findAt(parsed.blocks, wanted)
      if (found) {
        useBuilderStore.getState().select(found.id)
        setSide('form')
      }
    }
  }, [tabId, readText])

  // After a change in the editor the blocks are read once the typing rests; a change made here is
  // read at once (see `edit`), so that the next key press works on the new state.
  useEffect(() => {
    const timer = setTimeout(() => void load(), DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [version, load])

  const selected = view && selectedId ? findBlock(view.blocks, selectedId) : undefined

  // The cursor of the editor selects the block it is in (split view). Only when the cursor moves:
  // a block that was just added keeps the selection although the cursor is still where it was.
  const viewRef = useRef<View | undefined>(undefined)
  useEffect(() => {
    viewRef.current = view
  }, [view])
  useEffect(() => {
    const current = viewRef.current
    if (!split || !current || current.error || cursorLine === undefined) return
    let inner: Block | undefined
    for (const block of flatBlocks(current.blocks)) {
      if (cursorLine < block.startLine || cursorLine > block.endLine) continue
      if (!inner || block.path.length > inner.path.length) inner = block
    }
    if (inner && inner.id !== useBuilderStore.getState().selectedId) select(inner.id)
  }, [split, cursorLine, select])

  /** Runs an operation on the text as it is now and writes the result into the editor. */
  const edit = useCallback(
    async (operation: (text: string) => OperationResult, after?: Block['path']) => {
      const text = await readText(tabId)
      if (text === undefined) return false
      const result = operation(text)
      if (!result.ok) {
        setMessage(result.reason)
        return false
      }
      setMessage(undefined)
      if (after) pendingPath.current = after
      const done = await applyText(tabId, result.text)
      if (done) await load()
      return done
    },
    [tabId, readText, applyText, setMessage, load],
  )

  const insertModule = useCallback(
    async (name: string, target: Target) => {
      const doc = await loadDoc(name)
      if (!doc) {
        setMessage(t('builder.noDoc'))
        return
      }
      const snippet = exampleTask(doc.examples, doc.name, plain(doc.shortDescription), doc.options)
      const text = (await readText(tabId)) ?? ''
      const place = clampTarget(text, target)
      await edit((current) => insertBlock(current, place, snippet), pathOf(place))
    },
    [edit, loadDoc, readText, tabId, setMessage, t],
  )

  const fillSnippet = useSnippetStore((state) => state.fill)
  const insertSnippet = useCallback(
    async (snippet: Snippet, target: Target) => {
      const filled = await fillSnippet(snippet)
      if (filled === undefined) return
      const parsed = parseBlocks(filled)
      if (parsed.error || parsed.blocks.length === 0) {
        setMessage(t('snippets.problem.yaml'))
        return
      }
      const lines = filled.replace(/\r/g, '').split('\n')
      const chunks = parsed.blocks.map((block) =>
        lines.slice(block.startLine - 1, block.endLine).join('\n'),
      )
      const place = clampTarget((await readText(tabId)) ?? '', target)
      await edit((current) => {
        // One task after the other, each behind the one before.
        let out = current
        let at = place.index
        for (const chunk of chunks) {
          const result = insertBlock(out, { ...place, index: at++ }, chunk)
          if (!result.ok) return result
          out = result.text
        }
        return { ok: true, text: out }
      }, pathOf(place))
    },
    [fillSnippet, edit, readText, tabId, setMessage, t],
  )

  /** Puts a role of the project into the `roles:` list of a play, at a place. */
  const insertRole = useCallback(
    async (name: string, target: Target) => {
      const place = clampTarget((await readText(tabId)) ?? '', target)
      await edit((current) => insertBlock(current, place, `- role: ${name}`), pathOf(place))
    },
    [edit, readText, tabId],
  )

  /** The play a role is added to: the selected one, the one around the selection, or the first. */
  const roleTarget = (blocks: Block[]): Target | undefined => {
    const play =
      selected?.type === 'play'
        ? selected
        : selected
          ? blocks.find((block) => block.type === 'play' && selected.path[0] === block.path[0])
          : blocks.find((block) => block.type === 'play')
    return play
      ? { parent: play.path, section: 'roles', index: Number.MAX_SAFE_INTEGER }
      : undefined
  }
  /** A new role: asked for in the dialog of the explorer, then put into the play like any other. */
  const [roleDialog, setRoleDialog] = useState<NameAction>()
  const onRoleCreated = (name: string) => {
    const target = roleTarget(view?.blocks ?? [])
    if (!target) setMessage(t('builder.role.createdNoPlay', { name }))
    else void insertRole(name, target)
  }
  const addRole = (name: string) => {
    const target = roleTarget(view?.blocks ?? [])
    if (!target) setMessage(t('builder.role.noPlay'))
    else void insertRole(name, target)
  }

  /** Control flow from the palette: a block (with or without an error branch) and a handler. */
  const addControl = (kind: ControlKind) => {
    const blocks = view?.blocks ?? []
    const text =
      kind === 'handler'
        ? `- name: ${t('builder.control.newHandler')}\n  ansible.builtin.debug:\n    msg: ${t('builder.control.placeholder')}`
        : `- name: ${t('builder.newBlock')}\n  block:\n    - name: ${t('builder.control.firstTask')}\n      ansible.builtin.debug:\n        msg: ${t('builder.control.placeholder')}` +
          (kind === 'block-rescue'
            ? `\n  rescue:\n    - name: ${t('builder.control.onError')}\n      ansible.builtin.debug:\n        msg: ${t('builder.control.placeholder')}`
            : '')
    const place = clampTarget(
      view?.text ?? '',
      targetFor(kind === 'handler' ? 'handler' : 'task', blocks),
    )
    void edit((current) => insertBlock(current, place, text), pathOf(place))
  }

  /** The place an added module goes: after the selected block, or into the (only) play. */
  const targetFor = (as: 'task' | 'handler', blocks: Block[]): Target => {
    const section = as === 'handler' ? 'handlers' : 'tasks'
    if (as === 'task' && selected && selected.type !== 'play' && selected.path.length > 1) {
      const parent = selected.path.slice(0, -2)
      const key = selected.path[selected.path.length - 2] as string
      const index = (selected.path[selected.path.length - 1] as number) + 1
      return parent.length === 0 && typeof key !== 'string'
        ? { index }
        : { parent, section: key, index }
    }
    if (as === 'task' && selected && selected.type !== 'play' && selected.path.length === 1)
      return { index: (selected.path[0] as number) + 1 }
    const play =
      selected?.type === 'play'
        ? selected
        : selected
          ? blocks.find((block) => block.type === 'play' && selected.path[0] === block.path[0])
          : blocks.find((block) => block.type === 'play')
    if (selected?.type === 'block' && as === 'task')
      return { parent: selected.path, section: 'block', index: Number.MAX_SAFE_INTEGER }
    if (play) return { parent: play.path, section, index: Number.MAX_SAFE_INTEGER }
    return { index: Number.MAX_SAFE_INTEGER }
  }

  const addModule = (name: string, as: 'task' | 'handler') =>
    void insertModule(name, targetFor(as, view?.blocks ?? []))
  const addSnippet = (snippet: Snippet) =>
    void insertSnippet(snippet, targetFor('task', view?.blocks ?? []))

  const actions: TreeActions = {
    select: (id) => {
      select(id)
      setSide('form')
      // In the split view the block's lines are shown (and marked) in the editor.
      const block = view ? findBlock(view.blocks, id) : undefined
      if (split && block) revealLines(tabId, block.startLine, block.endLine)
    },
    move: (from, target) => {
      const after = (() => {
        const sameList =
          JSON.stringify(from.slice(0, -1)) ===
          JSON.stringify(target.parent ? [...target.parent, target.section] : [])
        if (sameList) {
          const at = from[from.length - 1] as number
          return [...from.slice(0, -1), target.index > at ? target.index - 1 : target.index]
        }
        return pathOf(target)
      })()
      void edit((text) => moveBlock(text, from, target), after)
    },
    insertModule: (name, target) => void insertModule(name, target),
    insertRole: (name, target) => void insertRole(name, target),
    insertSnippet: (id, target) => {
      const snippet = useSnippetStore.getState().list?.snippets.find((entry) => entry.id === id)
      if (snippet) void insertSnippet(snippet, target)
    },
    remove: (block) => {
      void edit((text) => deleteBlock(text, block.path))
      if (block.id === selectedId) select(undefined)
    },
  }

  const onField = (route: string[], field: FormField, raw: string, present: boolean) => {
    if (!selected) return
    void edit((text) => {
      const result = applyField(text, selected.path, route, field, raw, present)
      return result.ok
        ? result
        : {
            ok: false,
            reason: t(`builder.problem.${result.reason}`, { defaultValue: result.reason }),
          }
    })
  }

  const move = (step: -1 | 1) => {
    if (!selected) return
    const parent = selected.path.slice(0, -1)
    const at = selected.path[selected.path.length - 1] as number
    const section = parent.length >= 2 ? (parent[parent.length - 1] as string) : undefined
    const owner = parent.length >= 2 ? parent.slice(0, -1) : undefined
    const target: Target = {
      ...(owner && { parent: owner, section: section! }),
      index: step === -1 ? at - 1 : at + 2,
    }
    if (step === -1 && at === 0) return
    actions.move(selected.path, target)
  }

  // The two side columns of the area can be dragged wider; the flow in the middle keeps room.
  const explorerWidth = useSettingsStore((state) => state.settings?.explorerWidth)
  const paletteSaved = useSettingsStore((state) => state.settings?.builderPaletteWidth)
  const propertiesSaved = useSettingsStore((state) => state.settings?.builderPropertiesWidth)
  const room = (windowWidth: number, other: number) =>
    windowWidth -
    NAVIGATION_WIDTH -
    (explorerWidth ?? EXPLORER_WIDTH_DEFAULT) -
    other -
    FLOW_MIN_WIDTH
  const paletteResize = useResizableWidth(
    'builderPaletteWidth',
    BUILDER_PALETTE_WIDTH_DEFAULT,
    PANEL_WIDTH_MIN,
    (windowWidth) => room(windowWidth, propertiesSaved ?? BUILDER_PROPERTIES_WIDTH_DEFAULT),
  )
  const propertiesResize = useResizableWidth(
    'builderPropertiesWidth',
    BUILDER_PROPERTIES_WIDTH_DEFAULT,
    PANEL_WIDTH_MIN,
    (windowWidth) => room(windowWidth, paletteSaved ?? BUILDER_PALETTE_WIDTH_DEFAULT),
  )
  if (!view) return null
  const text = view.text
  const hasPlays = view.blocks.some((block) => block.type === 'play')
  const list = diagnostics ?? []

  /** The selected block as a snippet: its lines, moved to column 0. */
  const saveSelectionAsSnippet = () => {
    if (!view || !selected) return
    const lines = view.text.replace(/\r/g, '').split('\n')
    useSnippetStore.getState().openSave(
      lines
        .slice(selected.startLine - 1, selected.endLine)
        .map((line) => line.slice(Math.min(selected.indent, /^ */.exec(line)![0].length)))
        .join('\n'),
    )
  }
  const flow = (
    <section
      className={cn(
        'flex min-h-0 min-w-0 flex-1 flex-col',
        layout === 'area' ? '' : stacked ? 'border-b' : 'border-r',
      )}
      aria-label={t('builder.flow')}
      data-testid="builder-flow"
    >
      {view.error && (
        <p
          role="alert"
          className="border-b bg-accent px-3 py-1.5 text-sm"
          data-testid="builder-invalid"
        >
          {t('builder.invalid', { error: view.error })}
        </p>
      )}
      {message && (
        <p
          role="alert"
          className="border-b px-3 py-1.5 text-sm text-destructive"
          data-testid="builder-message"
        >
          {message}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-1.5">
        <Button
          size="sm"
          variant="outline"
          disabled={!!view.error}
          onClick={() =>
            void edit(
              (current) =>
                insertBlock(
                  current,
                  { index: Number.MAX_SAFE_INTEGER },
                  `- name: ${t('builder.newPlay')}\n  hosts: all`,
                ),
              [parseBlocks(text).blocks.length],
            )
          }
          data-testid="builder-add-play"
        >
          <Plus aria-hidden />
          {t('builder.addPlay')}
        </Button>
        {selected && selected.type !== 'play' && selected.type !== 'raw' && (
          <>
            {selected.type !== 'role' && (
              <Button
                size="sm"
                variant="ghost"
                onClick={saveSelectionAsSnippet}
                data-testid="builder-save-snippet"
              >
                {t('snippets.saveAs')}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => move(-1)}
              aria-label={t('builder.moveUp')}
              data-testid="builder-up"
            >
              <ArrowUp aria-hidden />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => move(1)}
              aria-label={t('builder.moveDown')}
              data-testid="builder-down"
            >
              <ArrowDown aria-hidden />
            </Button>
            {selected.type !== 'role' && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  void edit((current) =>
                    wrapInBlock(current, [selected.path], t('builder.newBlock')),
                  )
                }
                data-testid="builder-wrap"
              >
                <Layers aria-hidden />
                {t('builder.wrap')}
              </Button>
            )}
          </>
        )}
        {selected && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => actions.remove(selected)}
            aria-label={t('builder.remove')}
            data-testid="builder-remove"
          >
            <Trash2 aria-hidden />
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {view.blocks.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="builder-empty">
            {t('builder.empty')}
          </p>
        ) : (
          <BlockTree
            blocks={view.blocks}
            selectedId={selectedId}
            diagnostics={list}
            actions={actions}
          />
        )}
        {view.blocks.length > 0 && !hasPlays && (
          <p className="pt-2 text-xs text-muted-foreground">{t('builder.taskFile')}</p>
        )}
      </div>
    </section>
  )

  const palettePanel = (
    <Palette
      onAdd={addModule}
      onAddSnippet={addSnippet}
      onAddRole={addRole}
      onAddControl={addControl}
      onNewRole={() => setRoleDialog({ type: 'role', dir: 'roles' })}
    />
  )
  const onRoleValue = (route: string[], raw: string) => {
    if (!selected) return
    void edit((current) => setRoleValue(current, selected.path, route, raw))
  }
  const onRoleTags = (tags: string[]) => {
    if (!selected) return
    void edit((current) => setRoleTags(current, selected.path, tags))
  }
  const formPanel =
    selected?.type === 'role' ? (
      <RoleForm text={text} block={selected} onValue={onRoleValue} onTags={onRoleTags} />
    ) : selected?.type === 'play' ? (
      <PlayForm text={text} block={selected} onChange={onField} />
    ) : selected && selected.type !== 'raw' ? (
      <TaskForm text={text} block={selected} file={path} onChange={onField} />
    ) : (
      <p className="p-4 text-sm text-muted-foreground" data-testid="builder-pick">
        {selected?.type === 'raw' ? t('builder.rawHint') : t('builder.pick')}
      </p>
    )

  const roleNameDialog = (
    <NameDialog
      action={roleDialog}
      onClose={() => setRoleDialog(undefined)}
      onRoleCreated={onRoleCreated}
      onAssistant={() => setRoleDialog({ type: 'assistant' })}
    />
  )

  if (layout === 'area') {
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-testid="builder" data-layout="area">
        <div className="flex min-h-0 flex-1">
          <aside
            className="relative flex shrink-0 flex-col border-r"
            style={{ width: paletteResize.width }}
            aria-label={t('builder.tab.palette')}
            data-testid="builder-palette-column"
          >
            <div className="flex min-h-0 flex-1 flex-col overflow-auto">{palettePanel}</div>
            <ResizeHandle
              value={paletteResize.width}
              min={paletteResize.min}
              max={paletteResize.max}
              defaultValue={paletteResize.defaultWidth}
              label={t('builder.resizePalette')}
              testId="builder-palette-resize"
              onChange={paletteResize.onChange}
              onCommit={paletteResize.onCommit}
            />
          </aside>
          {flow}
          <aside
            className="relative flex shrink-0 flex-col border-l"
            style={{ width: propertiesResize.width }}
            aria-label={t('builder.tab.form')}
            data-testid="builder-properties-column"
          >
            <ResizeHandle
              edge="left"
              value={propertiesResize.width}
              min={propertiesResize.min}
              max={propertiesResize.max}
              defaultValue={propertiesResize.defaultWidth}
              label={t('builder.resizeProperties')}
              testId="builder-properties-resize"
              onChange={propertiesResize.onChange}
              onCommit={propertiesResize.onCommit}
            />
            <div className="min-h-0 flex-1 overflow-auto">{formPanel}</div>
            {selected && selected.type !== 'play' && selected.type !== 'raw' && (
              <div className="flex flex-col gap-2 border-t p-3">
                {selected.type !== 'role' && (
                  <Button
                    variant="outline"
                    onClick={saveSelectionAsSnippet}
                    data-testid="properties-save-snippet"
                  >
                    {t('builder.properties.saveSnippet')}
                  </Button>
                )}
                <Button
                  variant="outline"
                  disabled
                  title={t('builder.properties.extractHint')}
                  data-testid="properties-extract-role"
                >
                  {t('builder.properties.extractRole')}
                </Button>
              </div>
            )}
          </aside>
        </div>
        <LiveYaml
          tabId={tabId}
          path={path}
          invalid={view.error !== undefined}
          findings={list.length}
        />
        {roleNameDialog}
      </div>
    )
  }

  return (
    <div
      ref={setFrame}
      className={cn('flex min-h-0 flex-1', stacked && 'flex-col')}
      data-testid="builder"
    >
      {flow}
      <aside
        className={cn('flex shrink-0 flex-col', stacked ? 'h-2/5 min-h-0' : 'w-80')}
        aria-label={t('builder.side')}
      >
        <div role="tablist" className="flex border-b">
          {(['form', 'palette'] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={side === id}
              onClick={() => setSide(id)}
              data-testid={`builder-tab-${id}`}
              className={cn(
                'flex-1 px-3 py-1.5 text-sm outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60',
                side === id
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted-foreground hover:bg-accent/50',
              )}
            >
              {t(`builder.tab.${id}`)}
            </button>
          ))}
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-auto">
          {side === 'palette' && palettePanel}
          {side === 'form' && formPanel}
        </div>
      </aside>
      {roleNameDialog}
    </div>
  )
}

/** The width of the navigation bar, and the least the flow keeps between the columns, in pixels. */
const NAVIGATION_WIDTH = 52
const FLOW_MIN_WIDTH = 320

/** The block at a path in a tree of blocks. */
function findAt(blocks: Block[], path: Block['path']): Block | undefined {
  for (const block of blocks) {
    if (block.path.length === path.length && block.path.every((part, i) => part === path[i]))
      return block
    for (const section of block.sections) {
      const found = findAt(section.blocks, path)
      if (found) return found
    }
  }
  return undefined
}
