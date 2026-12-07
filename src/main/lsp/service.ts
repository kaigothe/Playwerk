import { join, relative } from 'node:path'
import type {
  CompletionResult,
  DefinitionLocation,
  EditorDiagnostic,
  HoverResult,
  LspEvent,
  LspLanguageId,
  LspStatus,
} from '@shared/lsp'
import { docCommentLines } from '@shared/doc-comments'
import { log } from '../log'
import { normaliseRelative } from '../workspace/safe-path'
import {
  convertCompletion,
  convertDefinition,
  convertDiagnostics,
  convertHover,
  toLspPosition,
} from './convert'
import { moduleHover, optionHover, type ModuleDocs } from './docs'
import { definitionFromProject } from './navigate'
import { pathToUri, uriToPath, type LanguageServerHost, type PublishedDiagnostics } from './host'
import { findTaskModules } from './tasks'
import { variableCompletion, type ProjectVariable } from './variables'
import { validateParameters } from './validate'

/** Whether a file is a playbook or part of a role: only those are Ansible's, other YAML is just YAML. */
export function languageIdFor(path: string, text: string): LspLanguageId | undefined {
  if (!/\.ya?ml$/i.test(path)) return undefined
  if (/(^|\/)roles\/[^/]+\/(tasks|handlers)\//.test(path)) return 'ansible'
  if (/(^|\/)(playbooks|tasks|handlers)\//.test(path)) return 'ansible'
  // A play names its hosts at the top level of the list.
  if (/^-\s+(hosts|import_playbook)\s*:|^\s{2}(hosts|import_playbook)\s*:/m.test(text))
    return 'ansible'
  return 'yaml'
}

export interface LspServiceDeps {
  /** The folder of the open project, or undefined. */
  getRoot: () => Promise<string | undefined>
  createHost: (root: string) => LanguageServerHost | Promise<LanguageServerHost>
  docs: ModuleDocs
  /** Whether a path of the project is a file; for finding roles and included files. */
  fileExists: (path: string) => Promise<boolean>
  /** The variables the project defines, for completion inside `{{ … }}`. */
  projectVariables?: () => Promise<ProjectVariable[]>
  /** Wait after the last change before the own check runs. Default 400 ms. */
  validationDelayMs?: number
}

interface DocumentState {
  version: number
  text: string
  languageId: LspLanguageId
  server: EditorDiagnostic[]
  own: EditorDiagnostic[]
  timer: NodeJS.Timeout | undefined
}

const NOT_READY: LspStatus = { state: 'stopped' }

/**
 * Editor intelligence for the open project: Hover, completion, definition and diagnostics. The
 * Ansible language server does most; what it does not give (a hover for a module it has no
 * text for, parameter names that do not exist) comes from `ansible-doc` and Playwerk's own check.
 * The window talks to this with project-relative paths and 1-based positions only.
 */
export class LspService {
  private host: LanguageServerHost | undefined
  private root: string | undefined
  private readonly documents = new Map<string, DocumentState>()
  private readonly listeners = new Set<(event: LspEvent) => void>()
  private status: LspStatus = NOT_READY

  constructor(private readonly deps: LspServiceDeps) {}

  get currentStatus(): LspStatus {
    return this.status
  }

  subscribe(listener: (event: LspEvent) => void): () => void {
    this.listeners.add(listener)
    listener({ type: 'status', status: this.status })
    // A window that subscribes late still gets what is already known.
    for (const [path, document] of this.documents) {
      const diagnostics = [...document.server, ...document.own]
      if (diagnostics.length > 0) listener({ type: 'diagnostics', path, diagnostics })
    }
    return () => this.listeners.delete(listener)
  }

  private emit(event: LspEvent): void {
    for (const listener of this.listeners) listener(event)
  }

  private setStatus(status: LspStatus): void {
    this.status = status
    this.emit({ type: 'status', status })
  }

  /** The host for the open project; another project gets a new one. */
  private async ensureHost(): Promise<LanguageServerHost | undefined> {
    const root = await this.deps.getRoot()
    if (root !== this.root) {
      const old = this.host
      this.host = undefined
      this.root = root
      for (const [, document] of this.documents) clearTimeout(document.timer)
      this.documents.clear()
      this.deps.docs.clear()
      if (old) void old.stop()
      if (root === undefined) {
        this.setStatus(NOT_READY)
        return undefined
      }

      const host = await this.deps.createHost(root)
      // The project may have changed while the host was being made.
      if (this.root !== root) return this.host
      host.onStatus((status) => {
        if (this.host !== host) return
        this.setStatus(status)
        if (status.state === 'ready') void this.warmUp(host, root)
      })
      host.onDiagnostics((published) => {
        if (this.host === host) this.onServerDiagnostics(published)
      })
      this.host = host
      // Not awaited: the window needs its answers, not the start. The host holds documents until it is ready.
      void host
        .start(root)
        .catch((error: unknown) => log.error('Language server could not start', error))
    }
    return this.host
  }

  /**
   * The server reads the list of modules when it is first asked for one, which takes about two
   * seconds: the first suggestions of a session would come after the third letter. Ask once, on a
   * document that is not the user's, so that the list is there when they type.
   */
  private async warmUp(host: LanguageServerHost, root: string): Promise<void> {
    const uri = pathToUri(join(root, '.playwerk-warmup.yml'))
    try {
      host.openDocument(uri, 'ansible', 1, '- hosts: all\n  tasks:\n    - name: warm\n      \n')
      await host.request('textDocument/completion', {
        textDocument: { uri },
        position: toLspPosition(4, 7),
      })
    } catch (error) {
      log.warn('Warming up the language server failed', error)
    } finally {
      host.closeDocument(uri)
    }
  }

  private uriFor(path: string): string {
    return pathToUri(join(this.root ?? '/', path))
  }

  private pathFor(uri: string): string | undefined {
    const absolute = uriToPath(uri)
    if (absolute === undefined || this.root === undefined) return undefined
    const rel = relative(this.root, absolute)
    return rel === '' || rel.startsWith('..') || rel.startsWith('/')
      ? undefined
      : rel.split('\\').join('/')
  }

  private onServerDiagnostics(published: PublishedDiagnostics): void {
    const path = this.pathFor(published.uri)
    const document = path === undefined ? undefined : this.documents.get(path)
    if (path === undefined || !document) return
    // The server's ansible-lint does not know the `#|` documentation lines: nothing on them counts.
    const docLines = new Set(docCommentLines(document.text))
    document.server = convertDiagnostics(published.diagnostics).filter(
      (diagnostic) => !docLines.has(diagnostic.line),
    )
    this.emit({ type: 'diagnostics', path, diagnostics: [...document.server, ...document.own] })
  }

  /* ---------- documents ---------- */

  async openDocument(path: string, text: string, version: number): Promise<void> {
    const rel = normaliseRelative(path)
    const host = await this.ensureHost()
    const languageId = languageIdFor(rel, text)
    // Only YAML goes to the server; a template or a script is not its business.
    if (!host || !languageId) return

    this.documents.set(rel, { version, text, languageId, server: [], own: [], timer: undefined })
    host.openDocument(this.uriFor(rel), languageId, version, text)
    this.scheduleValidation(rel, 0)
  }

  async changeDocument(path: string, text: string, version: number): Promise<void> {
    const rel = normaliseRelative(path)
    const host = await this.ensureHost()
    const document = this.documents.get(rel)
    if (!host || !document) return
    document.version = version
    document.text = text
    host.changeDocument(this.uriFor(rel), version, text)
    this.scheduleValidation(rel, this.deps.validationDelayMs ?? 400)
  }

  /** The file was written to disk: ansible-lint checks it again. */
  async saveDocument(path: string): Promise<void> {
    const rel = normaliseRelative(path)
    if (!this.documents.has(rel)) return
    this.host?.saveDocument(this.uriFor(rel))
  }

  async closeDocument(path: string): Promise<void> {
    const rel = normaliseRelative(path)
    const document = this.documents.get(rel)
    if (!document) return
    clearTimeout(document.timer)
    this.documents.delete(rel)
    this.host?.closeDocument(this.uriFor(rel))
    this.emit({ type: 'diagnostics', path: rel, diagnostics: [] })
  }

  /** Runs the own check after a pause, so typing does not start one per keystroke. */
  private scheduleValidation(path: string, delayMs: number): void {
    const document = this.documents.get(path)
    if (!document || document.languageId !== 'ansible') return
    clearTimeout(document.timer)
    document.timer = setTimeout(() => {
      const { version, text } = document
      void validateParameters(text, (name) => this.deps.docs.get(name)).then((own) => {
        // The text may have changed while the check ran; its answer is then of no use.
        if (this.documents.get(path) !== document || document.version !== version) return
        document.own = own
        this.emit({ type: 'diagnostics', path, diagnostics: [...document.server, ...own] })
      })
    }, delayMs)
  }

  /* ---------- requests ---------- */

  async hover(
    path: string,
    line: number,
    column: number,
    signal?: AbortSignal,
  ): Promise<HoverResult | null> {
    const rel = normaliseRelative(path)
    const host = await this.ensureHost()
    const document = this.documents.get(rel)
    if (!document) return null

    if (host && this.status.state === 'ready') {
      try {
        const result = convertHover(
          await host.request(
            'textDocument/hover',
            { textDocument: { uri: this.uriFor(rel) }, position: toLspPosition(line, column) },
            signal,
          ),
        )
        if (result) return result
      } catch (error) {
        if (signal?.aborted) return null
        log.warn('Hover from the language server failed', error)
      }
    }
    return this.hoverFromDocs(document.text, line, column)
  }

  /** The hover without the server: from `ansible-doc`, for a module name or one of its parameters. */
  private async hoverFromDocs(
    text: string,
    line: number,
    column: number,
  ): Promise<HoverResult | null> {
    const contains = (range: {
      line: number
      column: number
      endLine: number
      endColumn: number
    }) => line === range.line && column >= range.column && column <= range.endColumn

    for (const task of findTaskModules(text)) {
      const onModule = contains(task.moduleRange)
      const param = task.params.find((candidate) => contains(candidate.range))
      if (!onModule && !param) continue
      const doc = await this.deps.docs.get(task.module)
      if (!doc) return null
      if (onModule) return { markdown: moduleHover(doc), range: task.moduleRange }
      const option = Object.values(doc.options).find(
        (candidate) => candidate.name === param!.name || candidate.aliases.includes(param!.name),
      )
      return option ? { markdown: optionHover(doc, option), range: param!.range } : null
    }
    return null
  }

  async complete(
    path: string,
    line: number,
    column: number,
    signal?: AbortSignal,
  ): Promise<CompletionResult> {
    const rel = normaliseRelative(path)
    const host = await this.ensureHost()
    if (!this.documents.has(rel)) return { items: [], isIncomplete: false }
    // The variables of the project do not need the server.
    if (!host || this.status.state !== 'ready') {
      return this.withProjectVariables(rel, line, column, { items: [], isIncomplete: false })
    }
    let result: CompletionResult = { items: [], isIncomplete: false }
    try {
      result = convertCompletion(
        await host.request(
          'textDocument/completion',
          { textDocument: { uri: this.uriFor(rel) }, position: toLspPosition(line, column) },
          signal,
        ),
      )
    } catch (error) {
      if (!signal?.aborted) log.warn('Completion from the language server failed', error)
    }
    return this.withProjectVariables(rel, line, column, result)
  }

  /** Adds the variables the project defines when the cursor is in an expression. */
  private async withProjectVariables(
    path: string,
    line: number,
    column: number,
    result: CompletionResult,
  ): Promise<CompletionResult> {
    const text = this.documents.get(path)?.text.split('\n')[line - 1]
    if (text === undefined || !this.deps.projectVariables) return result
    try {
      const own = variableCompletion(text, column, await this.deps.projectVariables())
      if (own.length === 0) return result
      const seen = new Set(result.items.map((item) => item.label))
      return { ...result, items: [...result.items, ...own.filter((item) => !seen.has(item.label))] }
    } catch (error) {
      log.warn('Could not add the variables of the project to the completion', error)
      return result
    }
  }

  async definition(path: string, line: number, column: number): Promise<DefinitionLocation[]> {
    const rel = normaliseRelative(path)
    const host = await this.ensureHost()
    const document = this.documents.get(rel)
    if (!host || !document) return []

    // Roles and included files first: the server has no answer for them, and they are what the
    // project is made of. What is left is for the server (modules, mostly outside the project).
    const own = await definitionFromProject(rel, document.text, line, column, this.deps.fileExists)
    if (own.length > 0 || this.status.state !== 'ready') return own

    try {
      return convertDefinition(
        await host.request('textDocument/definition', {
          textDocument: { uri: this.uriFor(rel) },
          position: toLspPosition(line, column),
        }),
        (uri) => this.pathFor(uri),
      )
    } catch (error) {
      log.warn('Definition from the language server failed', error)
      return []
    }
  }

  /** Stops the server (the app is closing, or the project was closed). */
  async stop(): Promise<void> {
    for (const [, document] of this.documents) clearTimeout(document.timer)
    this.documents.clear()
    const host = this.host
    this.host = undefined
    this.root = undefined
    this.setStatus(NOT_READY)
    await host?.stop()
  }

  /** The process id of the server, for the memory measurement of the tests. */
  get serverPid(): number | undefined {
    return this.host?.pid
  }
}
