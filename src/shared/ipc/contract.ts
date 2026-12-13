import { CLEANUP_KINDS, type CleanupReport } from '../cleanup'
import type {
  GitIdentity,
  GitProgressEvent,
  GitRemoteCheck,
  GitSetupInfo,
  GitSetupResult,
} from '../git-write'
import type {
  CommitFile,
  CommitInfo,
  FileDiff,
  GitChange,
  GitLogPage,
  GitOverview,
  VaultDiffResult,
  GitRead,
} from '../git'
import { z } from 'zod'
import { VARIABLE_TYPES, type GeneratedFile } from '../role-assistant'
import type {
  CheckResult,
  EncryptSecretResult,
  HookActionResult,
  HookStatus,
  SecretsResult,
} from '../check'
import type {
  AppliesToResult,
  HostVariablesResult,
  ModelSummary,
  VariableInfo,
} from '../project-model/query'
import type { HostsResult, ProjectFingerprint, RunEvent, TagsResult } from '../run'
import type {
  ConnectionTestEvent,
  InventoryApplied,
  InventoryConverted,
  InventoryPreview,
  InventoryResult,
  InventorySources,
} from '../inventory'
import {
  MAX_VAULT_TEXT_BYTES,
  type DecryptValueResult,
  type UnlockResult,
  type VaultReadResult,
  type VaultOverview,
  type VaultStatus,
} from '../vault'
import type { CompletionResult, DefinitionLocation, HoverResult, LspEvent } from '../lsp'
import type { LiveFactsResult, LiveHostResult, LiveRevealResult } from '../live'
import type { LibraryResult, SetDescriptionResult } from '../var-library'
import type { AppInfo } from '../app-info'
import type { ConnectionResult, TerminalEvent } from '../terminal'
import { ALERT_LIMIT_MAX, ALERT_LIMIT_MIN, type Series } from '../monitor'
import type { DiffReply, EvaluateReply, RenderReply, TemplateContext } from '../template'
import {
  PLUGIN_TYPES,
  type AiSearchState,
  type DetailReply,
  type IndexStatus,
  type SearchReply,
} from '../modules'
import type { SystemSampleReply } from '../system-info'
import type { DriftCheckResult, DriftState } from '../drift'
import type { Snippet, SnippetList } from '../snippet'
import type { NotificationTarget } from '../notification'
import type { AiModelStatus, AiSelfTest, AiWorkerStatus } from '../ai'
import type { RunDetailResult, RunHistoryList } from '../history'
import { runOutcomes } from '../history'
import type { RecordingExportResult, RecordingInfo, RecordingReadResult } from '../recording'
import type { EnvironmentReport } from '../bridge/environment'
import {
  AUTO_SAVE_DELAY_MAX_MS,
  AUTO_SAVE_DELAY_MIN_MS,
  EXPLORER_WIDTH_MAX,
  EXPLORER_WIDTH_MIN,
  autoSaveModes,
  environmentColors,
  languages,
  MAX_ENVIRONMENTS,
  themes,
  type ProjectInfo,
  DRIFT_INTERVAL_MAX_MINUTES,
  DRIFT_INTERVAL_MIN_MINUTES,
  MAX_DRIFT_CHECKS,
  type RecentProject,
  type UserSettings,
} from '../project'
import {
  MAX_EDITABLE_BYTES,
  type DirectoryListing,
  type FileContent,
  type FileStat,
  type GitStatus,
  type WorkspaceChange,
} from '../workspace'
import { installMethods, type InstallEvent, type InstallPlan } from '../bridge/install'

/*
 * The IPC contract: every call from the renderer into the main process is declared here,
 * with a zod schema for its input and the type of its result.
 *
 * - The main process must implement every entry (src/main/ipc/implementation.ts); a missing
 *   or mistyped implementation fails the type check.
 * - The main process validates every input against its schema before running the handler.
 * - The preload script turns the contract into `window.playwerk.<area>.<name>`.
 *
 * A procedure answers once with an IpcResult. A stream sends events over its own MessagePort
 * until it ends, fails or the renderer cancels it.
 */

declare const resultType: unique symbol
declare const eventType: unique symbol

export interface Procedure<I extends z.ZodType, O> {
  readonly kind: 'procedure'
  readonly input: I
  /** Type-level only: the result type. */
  readonly [resultType]?: O
}

export interface Stream<I extends z.ZodType, E> {
  readonly kind: 'stream'
  readonly input: I
  /** Type-level only: the event type. */
  readonly [eventType]?: E
}

export function procedure<I extends z.ZodType>(input: I) {
  return { returns: <O>(): Procedure<I, O> => ({ kind: 'procedure', input }) }
}

export function stream<I extends z.ZodType>(input: I) {
  return { emits: <E>(): Stream<I, E> => ({ kind: 'stream', input }) }
}

const lspDocument = z.object({
  path: z.string().min(1).max(4096),
  text: z.string().max(MAX_EDITABLE_BYTES * 2),
  version: z.int().min(0),
})

const lspPosition = z.object({
  path: z.string().min(1).max(4096),
  line: z.int().min(1),
  column: z.int().min(1),
})

/** What a run is asked with: the same for starting it and for asking which hosts it would touch. */
const runOptionsSchema = z.object({
  playbook: z.string().min(1).max(4096),
  source: z.string().min(1).max(4096).optional(),
  limit: z.string().max(4096).optional(),
  tags: z.array(z.string().max(128)).max(200),
  skipTags: z.array(z.string().max(128)).max(200),
  mode: z.enum(['check', 'run']),
  diff: z.boolean(),
  become: z.boolean(),
  extraVars: z.record(z.string().max(128), z.string().max(4096)),
  verbosity: z.number().int().min(0).max(4),
})

const name = z.string().min(1).max(255)

/** The changes the inventory forms can make (see `InventoryChange`). The checks of names are in the main process. */
const inventoryChange = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('saveHost'),
    name,
    groups: z.array(name).max(100),
    vars: z.record(z.string().max(128), z.string().max(4096)),
    varsIn: z.enum(['inventory', 'host_vars']),
  }),
  z.object({ type: z.literal('removeHost'), name }),
  z.object({ type: z.literal('addGroup'), name, parent: name.optional() }),
  z.object({ type: z.literal('renameGroup'), from: name, to: name }),
  z.object({ type: z.literal('removeGroup'), name }),
  z.object({ type: z.literal('moveGroup'), name, parent: name.optional() }),
])

const templateRequest = z.object({
  path: z.string().min(1).max(4096),
  host: z.string().min(1).max(200),
  source: z.string().min(1).max(4096).optional(),
  play: z
    .object({ playbook: z.string().min(1).max(4096), play: z.string().min(1).max(500) })
    .optional(),
  extraVars: z.string().max(100_000).optional(),
})

const alertLimitSchema = z.object({
  enabled: z.boolean(),
  percent: z.int().min(ALERT_LIMIT_MIN).max(ALERT_LIMIT_MAX),
})

export const ipcContract = {
  app: {
    /** Version and platform facts for the about line and diagnostics. */
    getInfo: procedure(z.undefined()).returns<AppInfo>(),
    /** Where the window is asked to go (a notification was chosen in the tray menu or on the screen). Ends when cancelled. */
    navigation: stream(z.undefined()).emits<NotificationTarget>(),
  },
  environment: {
    /** Looks for ansible, git and friends and checks their versions (the "Umgebung" view). */
    detect: procedure(z.undefined()).returns<EnvironmentReport>(),
    /**
     * How Playwerk could install Ansible on this machine, or with `repair` how it could fix tools
     * that are broken or too old. Nothing is changed.
     */
    planInstall: procedure(z.object({ repair: z.boolean() }).optional()).returns<InstallPlan>(),
    /**
     * Installs Ansible with the given method, which must be the one `planInstall` offers (so the
     * user confirms what they saw). The commands are fixed in the main process. Cancellable.
     */
    install: stream(z.object({ method: z.enum(installMethods) })).emits<InstallEvent>(),
  },
  project: {
    /** The open project; right after the start, the one that was open last time (or null). */
    current: procedure(z.undefined()).returns<ProjectInfo | null>(),
    /** Shows the system's folder dialog and opens the chosen folder; null when cancelled. */
    open: procedure(z.undefined()).returns<ProjectInfo | null>(),
    /** Opens a folder by path (drag and drop, recent list). It must be an existing folder. */
    openPath: procedure(z.object({ path: z.string().min(1).max(4096) })).returns<ProjectInfo>(),
    /** Shows the system's folder dialog for the place of a new project; null when cancelled. */
    chooseParent: procedure(z.undefined()).returns<string | null>(),
    /**
     * Creates `<parent>/<name>/` with an `ansible.cfg` and a first role (`ansible-galaxy role
     * init`), then opens it. Fails with `exists` when the folder is there, `invalid-input` for
     * bad names and `unavailable` when ansible-galaxy is missing or fails.
     */
    create: procedure(
      z.object({
        parent: z.string().min(1).max(4096),
        name: z.string().min(1).max(100),
        role: z.string().min(1).max(100),
      }),
    ).returns<ProjectInfo>(),
    close: procedure(z.undefined()).returns<void>(),
    recent: procedure(z.undefined()).returns<RecentProject[]>(),
    /** Saves which servers have their load measured, in `.playwerk/project.json`. */
    saveMonitoredHosts: procedure(
      z.object({ hosts: z.array(z.string().min(1).max(255)).max(200) }),
    ).returns<ProjectInfo>(),
    /** Saves the drift checks (which playbooks on which servers, how often) in `.playwerk/project.json`. */
    saveDrift: procedure(
      z.object({
        checks: z
          .array(
            z.object({
              playbook: z.string().min(1).max(1024),
              limit: z.string().min(1).max(500).optional(),
              inventory: z.string().min(1).max(1024).optional(),
            }),
          )
          .max(MAX_DRIFT_CHECKS),
        intervalMinutes: z.int().min(DRIFT_INTERVAL_MIN_MINUTES).max(DRIFT_INTERVAL_MAX_MINUTES),
      }),
    ).returns<ProjectInfo>(),
    /** Saves the environments (colour and protection of groups of servers) in `.playwerk/project.json`. */
    saveEnvironments: procedure(
      z.object({
        environments: z
          .array(
            z.object({
              name: z.string().min(1).max(40),
              groups: z.array(z.string().max(128)).max(100),
              color: z.enum(environmentColors),
              protection: z.enum(['none', 'high']),
            }),
          )
          .max(MAX_ENVIRONMENTS),
      }),
    ).returns<ProjectInfo>(),
  },
  workspace: {
    /** The entries of one folder of the open project (`dir` is relative; empty is the project). */
    list: procedure(z.object({ dir: z.string().max(4096) })).returns<DirectoryListing>(),
    /** The paths of all files of the project (for the command palette); at most 20000. */
    paths: procedure(z.undefined()).returns<string[]>(),
    /** Creates an empty file or a folder; fails when the path exists. */
    create: procedure(
      z.object({ path: z.string().min(1).max(4096), kind: z.enum(['file', 'directory']) }),
    ).returns<void>(),
    rename: procedure(
      z.object({ from: z.string().min(1).max(4096), to: z.string().min(1).max(4096) }),
    ).returns<void>(),
    /** Copies a file or folder within the project; fails when the target exists. */
    copy: procedure(
      z.object({ from: z.string().min(1).max(4096), to: z.string().min(1).max(4096) }),
    ).returns<void>(),
    /** Creates the folders and starter files of a role in a folder named `roles`. */
    createRole: procedure(
      z.object({ dir: z.string().min(1).max(4096), name: z.string().min(1).max(100) }),
    ).returns<void>(),
    /** Moves to the system's trash. */
    trash: procedure(z.object({ path: z.string().min(1).max(4096) })).returns<void>(),
    /** Shows the entry (or, with an empty path, the project) in the system's file manager. */
    reveal: procedure(z.object({ path: z.string().max(4096) })).returns<void>(),
    /** Reads a file for the editor; vault, binary and very large files are reported, not sent. */
    readFile: procedure(z.object({ path: z.string().min(1).max(4096) })).returns<FileContent>(),
    /**
     * Saves a text file atomically. With `expectedMtimeMs` it fails with `conflict` when the file
     * was changed by someone else since it was read.
     */
    writeFile: procedure(
      z.object({
        path: z.string().min(1).max(4096),
        content: z.string().max(MAX_EDITABLE_BYTES * 2),
        expectedMtimeMs: z.number().optional(),
        bom: z.boolean().optional(),
      }),
    ).returns<FileStat>(),
    /** Modification time and size of several files; null for a file that is gone. */
    stat: procedure(z.object({ paths: z.array(z.string().max(4096)).max(200) })).returns<
      Record<string, FileStat | null>
    >(),
    /** Tells when something in the project (or its Git state) changed. Ends when cancelled. */
    watch: stream(z.object({})).emits<WorkspaceChange>(),
  },
  lsp: {
    /** A file was opened in the editor: its text, for hover, completion and diagnostics. */
    openDocument: procedure(lspDocument).returns<void>(),
    /** The text of an open file changed (the whole text, with a version that only goes up). */
    changeDocument: procedure(lspDocument).returns<void>(),
    /** The open file was written to disk: ansible-lint looks at the saved file. */
    saveDocument: procedure(z.object({ path: z.string().min(1).max(4096) })).returns<void>(),
    closeDocument: procedure(z.object({ path: z.string().min(1).max(4096) })).returns<void>(),
    /** Positions are 1-based, like Monaco's. */
    hover: procedure(lspPosition).returns<HoverResult | null>(),
    complete: procedure(lspPosition).returns<CompletionResult>(),
    /** Only places inside the project are returned. */
    definition: procedure(lspPosition).returns<DefinitionLocation[]>(),
    /** The status of the language server and the diagnostics of open files. Ends when cancelled. */
    events: stream(z.object({})).emits<LspEvent>(),
  },
  modules: {
    /** Searches the modules and plugins `ansible-doc` knows; the first call starts reading them (see `status`). */
    search: procedure(
      z.object({
        query: z.string().max(200),
        collection: z.string().max(200).optional(),
        type: z.enum(PLUGIN_TYPES).optional(),
        limit: z.int().min(1).max(1000).optional(),
      }),
    ).returns<SearchReply>(),
    /** The documentation of one module or plugin. */
    detail: procedure(
      z.object({ name: z.string().min(1).max(200), type: z.enum(PLUGIN_TYPES).optional() }),
    ).returns<DetailReply>(),
    /** Reads everything again, without the cache. */
    rebuild: procedure(z.undefined()).returns<void>(),
    /** The state of the index (reading with progress, ready, failed); the current one first. Ends when cancelled. */
    status: stream(z.object({})).emits<IndexStatus>(),
    /** What the AI search is doing (model, process, vectors of the modules), now and each time it changes. Ends when cancelled. */
    ai: stream(z.object({})).emits<AiSearchState>(),
  },
  template: {
    /** A template as Ansible renders it for one server (nothing is changed anywhere). */
    render: procedure(templateRequest).returns<RenderReply>(),
    /** The difference between the template, rendered for a server, and the file on that server (a check run). */
    diff: procedure(
      templateRequest.extend({ dest: z.string().min(1).max(1024) }),
    ).returns<DiffReply>(),
    /** An expression or a template typed by the user, for a server or with own values only (the Jinja playground). */
    evaluate: procedure(
      z.object({
        input: z.string().min(1).max(20_000),
        host: z.string().max(200).optional(),
        source: z.string().min(1).max(4096).optional(),
        extraVars: z.string().max(100_000).optional(),
      }),
    ).returns<EvaluateReply>(),
    /** The plays of the project and the targets its tasks give for this template. */
    context: procedure(z.object({ path: z.string().min(1).max(4096) })).returns<TemplateContext>(),
  },
  vault: {
    /** Which vault IDs the project knows and whether each is unlocked. Passwords kept in the keychain are taken up here. */
    status: procedure(z.undefined()).returns<VaultStatus>(),
    /** Where the project keeps things encrypted, and where secrets stand in plain text: names and places, never values. */
    overview: procedure(z.undefined()).returns<VaultOverview>(),
    /**
     * Tries the password on a file of that vault and, if it is right, keeps it for the session and
     * with `remember` in the system's keychain. The password goes to the main process and never back.
     */
    unlock: procedure(
      z.object({
        id: z.string().min(1).max(64),
        password: z.string().min(1).max(1024),
        remember: z.boolean(),
      }),
    ).returns<UnlockResult>(),
    /** Forgets the password of one ID, or of all, also in the keychain. */
    lock: procedure(z.object({ id: z.string().min(1).max(64).optional() })).returns<VaultStatus>(),
    /** The decrypted text of an encrypted file, for editing. Only while the vault is unlocked. */
    readFile: procedure(z.object({ path: z.string().min(1).max(4096) })).returns<VaultReadResult>(),
    /** Encrypts the text and writes the file; the text never reaches the disk as it is. Fails with `conflict` if the file changed. */
    writeFile: procedure(
      z.object({
        path: z.string().min(1).max(4096),
        content: z.string().max(MAX_VAULT_TEXT_BYTES * 2),
        expectedMtimeMs: z.number().optional(),
      }),
    ).returns<FileStat>(),
    /** The text of an inline `!vault` value. */
    decryptValue: procedure(
      z.object({
        ciphertext: z
          .string()
          .min(1)
          .max(MAX_VAULT_TEXT_BYTES * 2),
      }),
    ).returns<DecryptValueResult>(),
    /** YAML for a variable with an encrypted value, to paste into a file. */
    encryptValue: procedure(
      z.object({
        id: z.string().min(1).max(64),
        text: z
          .string()
          .min(1)
          .max(MAX_VAULT_TEXT_BYTES * 2),
        name: z.string().min(1).max(128),
      }),
    ).returns<{ yaml: string }>(),
  },
  inventory: {
    /** The inventories of the project (`.playwerk/project.json`, `ansible.cfg`, usual places). */
    sources: procedure(z.undefined()).returns<InventorySources>(),
    /** Lists hosts and groups of one inventory (a path inside the project) with `ansible-inventory`. */
    load: procedure(z.object({ source: z.string().min(1).max(4096) })).returns<InventoryResult>(),
    /** What a change made through the forms would do to the files; nothing is written. */
    preview: procedure(
      z.object({ source: z.string().min(1).max(4096), change: inventoryChange }),
    ).returns<InventoryPreview>(),
    /** Writes the change and checks with Ansible that the inventory is still valid; if not, the files are put back. */
    apply: procedure(
      z.object({ source: z.string().min(1).max(4096), change: inventoryChange }),
    ).returns<InventoryApplied>(),
    /** Writes an INI inventory as a new YAML file next to it. */
    convert: procedure(
      z.object({ source: z.string().min(1).max(4096) }),
    ).returns<InventoryConverted>(),
    /**
     * Asks `ansible.builtin.ping` whether a host, a group (`pattern`) or all hosts (`all`) can be
     * reached, and emits each host's answer as it comes. Cancellable.
     */
    testConnection: stream(
      z.object({ source: z.string().min(1).max(4096), pattern: z.string().min(1).max(255) }),
    ).emits<ConnectionTestEvent>(),
  },
  check: {
    /** ansible-lint for the whole project, or for a folder or file (`target`, relative to the project). */
    lint: procedure(z.object({ target: z.string().max(4096).optional() })).returns<CheckResult>(),
    /** Looks for secrets in the clear: in one file (when it is saved), in chosen files or in the whole project. */
    secrets: procedure(
      z.object({
        path: z.string().max(4096).optional(),
        /** Only these files (what a commit would take in). */
        paths: z.array(z.string().min(1).max(4096)).max(1000).optional(),
      }),
    ).returns<SecretsResult>(),
    /** Replaces the value of the variable found at that line by its encrypted form. */
    encryptSecret: procedure(
      z.object({
        path: z.string().min(1).max(4096),
        line: z.number().int().min(1),
        /** Which unlocked vault encrypts it; the first unlocked one when left out. */
        id: z.string().min(1).max(64).optional(),
      }),
    ).returns<EncryptSecretResult>(),
    /** Adds an exception with a reason to `.playwerk/secrets-ignore`. */
    ignoreSecret: procedure(
      z.object({
        path: z.string().min(1).max(4096),
        rule: z.string().min(1).max(64),
        reason: z.string().min(3).max(500),
      }),
    ).returns<void>(),
    /** Whether the Git hook that scans staged files for secrets is installed. */
    hookStatus: procedure(z.undefined()).returns<HookStatus>(),
    /** Installs the hook; an existing hook of another kind is never changed (the answer says what to add to it). */
    installHook: procedure(z.undefined()).returns<HookActionResult>(),
    /** Removes the hook, when Playwerk installed it. */
    removeHook: procedure(z.undefined()).returns<HookActionResult>(),
    /** `ansible-playbook --syntax-check` for one playbook. */
    syntax: procedure(z.object({ playbook: z.string().min(1).max(4096) })).returns<CheckResult>(),
  },
  run: {
    /**
     * Runs a playbook with `ansible-playbook` and emits what happens: the events of the callback
     * plugin, other output lines, and at the end the exit code. Cancelling stops the run and all
     * processes it started. One run at a time.
     */
    start: stream(runOptionsSchema).emits<RunEvent>(),
    /** The hosts a run with these options would touch (`--list-hosts`); nothing is run. */
    listHosts: procedure(runOptionsSchema).returns<HostsResult>(),
    /** A fingerprint of the project's files, for noticing changes since a check. */
    fingerprint: procedure(z.undefined()).returns<ProjectFingerprint>(),
    /** The tags a playbook uses. */
    listTags: procedure(
      z.object({
        playbook: z.string().min(1).max(4096),
        source: z.string().min(1).max(4096).optional(),
      }),
    ).returns<TagsResult>(),
  },
  docs: {
    /**
     * The variables of the project that have documentation (`#|` lines above them), by name. The
     * text is Markdown, to be shown by a renderer that does not run what it contains.
     */
    variables: procedure(z.undefined()).returns<
      Record<string, { markdown: string; path: string; line: number }>
    >(),
    /**
     * Writes the documentation of the project: the README of each role (only the part between the
     * markers) and/or an HTML overview in a folder of the project (`docs/html` when left out).
     */
    export: procedure(
      z.object({
        readme: z.boolean(),
        html: z.boolean(),
        outDir: z.string().min(1).max(1024).optional(),
      }),
    ).returns<{ readmes: string[]; html: string[]; htmlDir: string | undefined }>(),
  },
  learn: {
    /**
     * Copies the bundled example project (it runs on this computer only) to the documents folder
     * and returns the folder of the copy; an earlier copy is never overwritten.
     */
    createExample: procedure(z.undefined()).returns<string>(),
  },
  roles: {
    /**
     * Writes the files of a new role in `roles/<name>` from the answers of the assistant; fails
     * when the role exists or the answers are not valid. Returns the files written.
     */
    create: procedure(
      z.object({
        name: z.string().min(1).max(100),
        purpose: z.string().max(300),
        platforms: z.array(z.string().min(1).max(40)).max(20),
        variables: z
          .array(
            z.object({
              name: z.string().min(1).max(100),
              description: z.string().max(1000),
              type: z.enum(VARIABLE_TYPES),
              default: z.string().max(1000),
              required: z.boolean(),
            }),
          )
          .max(100),
        molecule: z.boolean(),
        author: z.string().max(100),
      }),
    ).returns<GeneratedFile['path'][]>(),
    /** Whether Docker answers (Molecule is offered only then). */
    dockerAvailable: procedure(z.undefined()).returns<boolean>(),
  },
  library: {
    /** Every variable of the project with its description, type and what the model knows. */
    list: procedure(z.undefined()).returns<LibraryResult>(),
    /** Writes the description (and type, example) where it belongs: the role's argument_specs or docs/variables.yml. */
    setDescription: procedure(
      z.object({
        name: z.string().min(1).max(256),
        description: z.string().max(4000),
        type: z.string().max(64).optional(),
        example: z.string().max(1000).optional(),
      }),
    ).returns<SetDescriptionResult>(),
  },
  live: {
    /**
     * The variables of a host as Ansible reports them (`ansible-inventory --host`); with `play`,
     * also what that play's own `vars` and `vars_files` add. Values from a vault stay encrypted.
     * Runs only when asked for.
     */
    host: procedure(
      z.object({
        host: z.string().min(1).max(255),
        source: z.string().min(1).max(4096).optional(),
        play: z
          .object({
            playbook: z.string().min(1).max(4096),
            play: z.string().min(1).max(512),
          })
          .optional(),
      }),
    ).returns<LiveHostResult>(),
    /** The value of a variable Playwerk held back (it may come from an encrypted file). */
    reveal: procedure(
      z.object({ host: z.string().min(1).max(255), name: z.string().min(1).max(256) }),
    ).returns<LiveRevealResult>(),
    /** The facts of a host (`setup`); from the cache unless `refresh`. */
    facts: procedure(
      z.object({
        host: z.string().min(1).max(255),
        source: z.string().min(1).max(4096).optional(),
        refresh: z.boolean().optional(),
      }),
    ).returns<LiveFactsResult>(),
  },
  model: {
    /** How many variables the project defines and uses, and which files could not be read. */
    summary: procedure(z.undefined()).returns<ModelSummary>(),
    /**
     * Where the variables of a host come from: for each, the definition that wins, the ones it
     * covers and why, by the rules of Ansible. `source` is the inventory to read the hosts and
     * groups from (the project's preferred one when left out).
     */
    host: procedure(
      z.object({
        host: z.string().min(1).max(255),
        source: z.string().min(1).max(4096).optional(),
        play: z
          .object({
            playbook: z.string().min(1).max(4096),
            play: z.string().min(1).max(512),
            roles: z.array(z.string().max(255)).max(200),
          })
          .optional(),
      }),
    ).returns<HostVariablesResult>(),
    /** The hosts a variable defined in a group_vars or host_vars file applies to, and where it wins. */
    appliesTo: procedure(
      z.object({ path: z.string().min(1).max(4096), name: z.string().min(1).max(256) }),
    ).returns<AppliesToResult>(),
    /** Every definition (file, line, level, scope, certainty) and use of one variable. */
    lookup: procedure(z.object({ name: z.string().min(1).max(256) })).returns<VariableInfo>(),
  },
  cleanup: {
    /** What is left over in the project: unused and undefined variables, redundant definitions, unused roles, templates and files. */
    report: procedure(z.undefined()).returns<CleanupReport>(),
    /** What taking a variable out of its file would change (the lines, with context), or why it cannot be done. */
    preview: procedure(
      z.object({
        path: z.string().min(1).max(4096),
        name: z.string().min(1).max(256),
        line: z.int().min(1),
      }),
    ).returns<
      | { ok: true; lines: Array<{ no: number; text: string; removed: boolean }> }
      | { ok: false; reason: string }
    >(),
    /** Takes the variable out of its file (the place is checked again first). */
    remove: procedure(
      z.object({
        path: z.string().min(1).max(4096),
        name: z.string().min(1).max(256),
        line: z.int().min(1),
      }),
    ).returns<{ ok: true } | { ok: false; reason: string }>(),
    /** Leaves a finding out of the report for good, with the reason, in `.playwerk/project.json`. */
    ignore: procedure(
      z.object({
        kind: z.enum(CLEANUP_KINDS),
        name: z.string().min(1).max(256).optional(),
        path: z.string().min(1).max(4096).optional(),
        reason: z.string().min(3).max(500),
      }),
    ).returns<void>(),
    /** Takes an exception back. */
    unignore: procedure(
      z.object({
        kind: z.enum(CLEANUP_KINDS),
        name: z.string().min(1).max(256).optional(),
        path: z.string().min(1).max(4096).optional(),
      }),
    ).returns<void>(),
  },
  terminal: {
    /**
     * Opens a terminal on a server and streams its output. Questions of the connection (an unknown
     * host key, a key passphrase) arrive as `prompt` events and are answered with `answer`.
     * Cancelling the stream closes the terminal.
     */
    open: stream(
      z.object({
        host: z.string().min(1).max(255),
        source: z.string().min(1).max(4096).optional(),
        cols: z.int().min(2).max(1000),
        rows: z.int().min(1).max(1000),
        /** Record the session (asciicast, in the app data). */
        record: z.boolean().optional(),
      }),
    ).emits<TerminalEvent>(),
    /** Starts or stops the recording of a running terminal; answers whether it is recorded now. */
    record: procedure(
      z.object({ id: z.string().min(1).max(100), on: z.boolean() }),
    ).returns<boolean>(),
    /** Keystrokes and pasted text for a terminal. */
    write: procedure(
      z.object({ id: z.string().min(1).max(100), data: z.string().max(1_000_000) }),
    ).returns<void>(),
    resize: procedure(
      z.object({
        id: z.string().min(1).max(100),
        cols: z.int().min(2).max(1000),
        rows: z.int().min(1).max(1000),
      }),
    ).returns<void>(),
    /** The answer to a `prompt` event: `accept` for a host key, `text` for a passphrase. */
    answer: procedure(
      z.object({
        promptId: z.string().min(1).max(100),
        accept: z.boolean().optional(),
        text: z.string().max(4096).optional(),
        /** With a passphrase: keep it in the system keychain. */
        remember: z.boolean().optional(),
      }),
    ).returns<void>(),
    /** How Playwerk would connect to a host (merged from inventory and ssh config; no secrets). */
    connection: procedure(
      z.object({
        host: z.string().min(1).max(255),
        source: z.string().min(1).max(4096).optional(),
      }),
    ).returns<ConnectionResult>(),
    /** The servers with an open connection. */
    connected: procedure(z.undefined()).returns<string[]>(),
    /** The servers with an open connection, now and each time it changes. */
    connections: stream(z.undefined()).emits<string[]>(),
    /** Ends the connection to one server, or to all when no host is given. */
    disconnect: procedure(
      z.object({ host: z.string().min(1).max(255).optional() }),
    ).returns<void>(),
  },
  system: {
    /** Load, memory, disks and uptime of a Linux server right now, over SSH (no terminal needed). */
    sample: procedure(
      z.object({
        host: z.string().min(1).max(255),
        source: z.string().min(1).max(4096).optional(),
      }),
    ).returns<SystemSampleReply>(),
  },
  monitor: {
    /** The measured load of one server over the last 24 hours (percent of cpu, memory, disk). */
    series: procedure(z.object({ host: z.string().min(1).max(255) })).returns<Series>(),
    /** Reads the chosen servers now, outside the 5-minute rhythm. */
    measureNow: procedure(z.undefined()).returns<void>(),
  },
  ai: {
    /** The state of the process that runs the model, now and each time it changes. Ends when cancelled. */
    status: stream(z.undefined()).emits<AiWorkerStatus>(),
    /** The model on disk and its download, now and each time it changes. Ends when cancelled. */
    model: stream(z.undefined()).emits<AiModelStatus>(),
    /** The first opening of the module explorer: starts the download once by itself, if the search is on. */
    ensureModel: procedure(z.undefined()).returns<AiModelStatus>(),
    /** Starts (or goes on with) the download. */
    download: procedure(z.undefined()).returns<AiModelStatus>(),
    /** Stops the download; what arrived stays. */
    cancelDownload: procedure(z.undefined()).returns<AiModelStatus>(),
    /** Deletes the model (and ends the process that holds it). */
    removeModel: procedure(z.undefined()).returns<AiModelStatus>(),
    /** Shows the folder of the model in the file manager. */
    revealModel: procedure(z.undefined()).returns<void>(),
    /** Embeds a fixed sentence and says how it went (starts the process if needed). */
    selfTest: procedure(z.undefined()).returns<AiSelfTest>(),
  },
  snippets: {
    /** The team snippets of the open project and the personal ones. */
    list: procedure(z.undefined()).returns<SnippetList>(),
    /** Saves a snippet (a new file, or replaces one). */
    save: procedure(
      z.object({
        scope: z.enum(['team', 'personal']),
        name: z.string().min(1).max(200),
        description: z.string().max(2000),
        body: z.string().min(1).max(65_536),
        replaceId: z.string().max(100).optional(),
      }),
    ).returns<Snippet>(),
    remove: procedure(z.object({ id: z.string().min(1).max(100) })).returns<void>(),
  },
  drift: {
    /** The checks of the open project with their latest result. */
    state: procedure(z.undefined()).returns<DriftState>(),
    /** Starts the checks in the background (all, or the one at `index`); see `state` for the result. */
    check: procedure(
      z.object({ index: z.int().min(0).max(19).optional() }),
    ).returns<DriftCheckResult>(),
  },
  history: {
    /** The runs of the open project, newest first, filtered. */
    list: procedure(
      z.object({
        playbook: z.string().max(1024).optional(),
        host: z.string().max(255).optional(),
        outcome: z.enum(runOutcomes).optional(),
        mode: z.enum(['check', 'run']).optional(),
        kind: z.enum(['run', 'drift']).optional(),
        from: z.number().optional(),
        to: z.number().optional(),
        limit: z.int().min(1).max(500).optional(),
      }),
    ).returns<RunHistoryList>(),
    /** One run with all its events. */
    detail: procedure(z.object({ id: z.int().min(1) })).returns<RunDetailResult>(),
    remove: procedure(z.object({ id: z.int().min(1) })).returns<void>(),
  },
  recordings: {
    /** The recordings of the open project, newest first; of one server when `host` is given. */
    list: procedure(z.object({ host: z.string().min(1).max(255).optional() })).returns<
      RecordingInfo[]
    >(),
    /** The text of a recording (asciicast v2) for the player. */
    read: procedure(z.object({ id: z.int().min(1) })).returns<RecordingReadResult>(),
    remove: procedure(z.object({ id: z.int().min(1) })).returns<void>(),
    /** Asks where to save, then copies the file there. */
    export: procedure(z.object({ id: z.int().min(1) })).returns<RecordingExportResult>(),
  },
  git: {
    /** Branch and state of each file; `isRepo: false` outside a repository, never an error. */
    status: procedure(z.undefined()).returns<GitStatus>(),
    /**
     * `git fetch --prune` of the project, with the progress Git prints. Cancellable; a failure
     * ends the stream with an error whose text starts with the reason (`no-auth`, `unreachable` …).
     */
    fetch: stream(z.undefined()).emits<GitProgressEvent>(),
    /**
     * Pull as a rebase (a merge only when the user's own Git configuration says `pull.rebase=false`).
     * Open changes: without `park` the stream fails with `dirty:`, with it they are put aside and
     * brought back afterwards.
     */
    pull: stream(z.object({ park: z.boolean() })).emits<GitProgressEvent>(),
    /** Push of the current branch; publishes it (`-u`) when it has no upstream; never forced. */
    push: stream(z.undefined()).emits<GitProgressEvent>(),
    /** The name and e-mail Git would use for a commit here. */
    identity: procedure(z.undefined()).returns<GitIdentity>(),
    /** Writes the identity for all repositories or only this one. */
    setIdentity: procedure(
      z.object({
        name: z.string().min(1).max(200),
        email: z.string().min(3).max(200),
        scope: z.enum(['global', 'local']),
      }),
    ).returns<void>(),
    /** Commits exactly the given files. Hooks run; a refusing hook's output is in the error. */
    commit: procedure(
      z.object({
        paths: z.array(z.string().min(1).max(4096)).max(2000),
        subject: z.string().min(1).max(500),
        body: z.string().max(20_000),
        amend: z.boolean(),
      }),
    ).returns<{ sha: string }>(),
    /** Takes back the last commit, keeping its changes staged; only while it is not pushed. */
    undoCommit: procedure(z.undefined()).returns<void>(),
    /** The last commit, and whether the branch has an upstream (so `unpushed` means something). */
    head: procedure(z.undefined()).returns<
      GitRead<{ commit: CommitInfo | undefined; hasUpstream: boolean }>
    >(),
    /** Takes back the changes of whole files; new files go to the trash. */
    discard: procedure(
      z.object({ paths: z.array(z.string().min(1).max(4096)).min(1).max(1000) }),
    ).returns<void>(),
    /** Adds a path to the project's .gitignore. */
    ignore: procedure(z.object({ path: z.string().min(1).max(4096) })).returns<void>(),
    /** The changed files of the project (M6-01); `no-repo` outside a repository. */
    changes: procedure(z.undefined()).returns<GitRead<{ changes: GitChange[] }>>(),
    /** The change of one file against HEAD. Over 1 MB or 5,000 lines: `too-large`. */
    diff: procedure(z.object({ path: z.string().min(1).max(4096) })).returns<
      GitRead<{ diff: FileDiff }>
    >(),
    /** One page (100) of the history of the current branch. */
    log: procedure(
      z.object({
        skip: z.int().min(0).max(1_000_000),
        /** Plain text in the message, or the start of a commit id. */
        text: z.string().max(200).optional(),
        author: z.string().max(200).optional(),
      }),
    ).returns<GitRead<GitLogPage>>(),
    /** The files of a commit with the number of added and deleted lines. */
    commitFiles: procedure(z.object({ sha: z.string().regex(/^[0-9a-f]{7,64}$/) })).returns<
      GitRead<{ files: CommitFile[]; additions: number; deletions: number }>
    >(),
    /** `git revert --no-edit`: only with a clean work tree and for a commit that is no merge. */
    revert: procedure(z.object({ sha: z.string().regex(/^[0-9a-f]{7,64}$/) })).returns<{
      sha: string
    }>(),
    commitDiff: procedure(
      z.object({ sha: z.string().regex(/^[0-9a-f]{7,64}$/), path: z.string().min(1).max(4096) }),
    ).returns<GitRead<{ diff: FileDiff }>>(),
    /** What the setup assistant needs: default branch name, identity, whether there is a repository. */
    setupInfo: procedure(z.undefined()).returns<GitSetupInfo>(),
    /** `git init`, `.gitignore`, hook and first commit; the answer says what was done or what stopped it. */
    setup: procedure(
      z.object({
        branch: z.string().min(1).max(255),
        message: z.string().min(1).max(500),
        gitignore: z.boolean(),
        hook: z.boolean(),
      }),
    ).returns<GitSetupResult>(),
    /** `git ls-remote --heads` with a time limit: reachable and empty, with content, or not reachable. */
    checkRemote: procedure(
      z.object({ url: z.string().min(1).max(2048) }),
    ).returns<GitRemoteCheck>(),
    /** Adds the remote; with `publish` and an empty remote, uploads the branch and sets the upstream. */
    connectRemote: procedure(
      z.object({
        name: z.string().min(1).max(64),
        url: z.string().min(1).max(2048),
        publish: z.boolean(),
        pullRebase: z.boolean(),
      }),
    ).returns<{ published: boolean; url: string }>(),
    /**
     * The diff of a file with encrypted values, values hidden (`••••••••`); `reveal` shows them for
     * this one answer. `plain` when nothing in the file is encrypted.
     */
    vaultDiff: procedure(
      z.object({ path: z.string().min(1).max(4096), reveal: z.boolean() }),
    ).returns<VaultDiffResult>(),
    /** Tells Git the conflicts of these files are resolved (`add`). */
    markResolved: procedure(
      z.object({ paths: z.array(z.string().min(1).max(4096)).min(1).max(1000) }),
    ).returns<void>(),
    /** Goes on with the running merge, rebase or cherry-pick; refuses while conflicts are left. */
    continueOperation: procedure(z.undefined()).returns<{ status: 'done' | 'conflicts' }>(),
    /** Cancels the running merge, rebase or cherry-pick. */
    abortOperation: procedure(z.undefined()).returns<void>(),
    /** Merges a local branch into the current one; a conflict leaves the merge running. */
    mergeBranch: procedure(z.object({ name: z.string().min(1).max(255) })).returns<{
      status: 'done' | 'conflicts'
    }>(),
    /** Switches branch; open changes are parked in a stash or carried along. */
    switchBranch: procedure(
      z.object({ name: z.string().min(1).max(255), changes: z.enum(['park', 'carry']) }),
    ).returns<void>(),
    /** A new branch from the current state, and switches to it. */
    createBranch: procedure(z.object({ name: z.string().min(1).max(255) })).returns<void>(),
    renameBranch: procedure(
      z.object({ from: z.string().min(1).max(255), to: z.string().min(1).max(255) }),
    ).returns<void>(),
    /** `-d`; `force` is `-D` for a branch that is not merged (the error then starts `not-merged:`). */
    deleteBranch: procedure(
      z.object({ name: z.string().min(1).max(255), force: z.boolean() }),
    ).returns<void>(),
    /** The branches that have changes parked on them by Playwerk. */
    parked: procedure(z.undefined()).returns<string[]>(),
    /** Brings back the newest parked changes of the current branch. */
    restoreParked: procedure(z.undefined()).returns<void>(),
    /** Branches, remotes and stashes. */
    overview: procedure(z.undefined()).returns<GitRead<GitOverview>>(),
  },
  settings: {
    get: procedure(z.undefined()).returns<UserSettings>(),
    /** Changes the given settings; `ansibleBinDir: null` removes the custom folder. */
    update: procedure(
      z.object({
        theme: z.enum(themes).optional(),
        language: z.enum(languages).optional(),
        trimTrailingWhitespace: z.boolean().optional(),
        renderDocBlocks: z.boolean().optional(),
        autoSave: z.enum(autoSaveModes).optional(),
        autoSaveDelayMs: z.int().min(AUTO_SAVE_DELAY_MIN_MS).max(AUTO_SAVE_DELAY_MAX_MS).optional(),
        runInTray: z.boolean().optional(),
        autostart: z.boolean().optional(),
        monitorAlerts: z.boolean().optional(),
        monitorLimits: z
          .object({
            disk: alertLimitSchema,
            mem: alertLimitSchema,
            cpu: alertLimitSchema,
          })
          .optional(),
        recordingRetentionDays: z.int().min(1).max(3650).optional(),
        runHistoryDays: z.int().min(1).max(3650).optional(),
        aiSearch: z.boolean().optional(),
        gitAutoFetch: z.boolean().optional(),
        learnMode: z.boolean().optional(),
        explorerWidth: z.int().min(EXPLORER_WIDTH_MIN).max(EXPLORER_WIDTH_MAX).optional(),
        ansibleBinDir: z.string().min(1).max(4096).nullable().optional(),
      }),
    ).returns<UserSettings>(),
  },
  shell: {
    /** Opens a link in the system browser. Only https is allowed. */
    openExternal: procedure(
      z.object({ url: z.url({ protocol: /^https$/, normalize: true }) }),
    ).returns<void>(),
  },
  diagnostics: {
    /** IPC self-test: emits `count` ticks, `intervalMs` apart. */
    ticker: stream(
      z.object({
        count: z.int().min(1).max(100),
        intervalMs: z.int().min(0).max(1000),
      }),
    ).emits<{ tick: number }>(),
  },
} as const

export type IpcContract = typeof ipcContract
export type IpcArea = keyof IpcContract
export type IpcEntry = Procedure<z.ZodType, unknown> | Stream<z.ZodType, unknown>

/** Channel names are namespaced so they never clash with Electron's or a library's. */
export function channelName(area: string, name: string): string {
  return `playwerk:${area}.${name}`
}

/** Main → preload message that hands over the MessagePort of a newly opened stream. */
export const STREAM_PORT_CHANNEL = 'playwerk:stream-port'

/** Lists every entry with its channel name. */
export function contractEntries(): {
  area: string
  name: string
  channel: string
  entry: IpcEntry
}[] {
  return Object.entries(ipcContract).flatMap(([area, entries]) =>
    Object.entries(entries).map(([name, entry]) => ({
      area,
      name,
      channel: channelName(area, name),
      entry: entry as IpcEntry,
    })),
  )
}

/* ---------- Results and errors ---------- */

/**
 * Error codes the renderer can rely on. The UI shows a translated text per code
 * (i18n key `errors.<code>`); `message` is a short technical text for logs and details.
 */
export const ipcErrorCodes = [
  'invalid-input',
  'forbidden',
  'not-found',
  /** A file or folder of that name is already there. */
  'exists',
  /** The file was changed by someone else after it was read. */
  'conflict',
  'cancelled',
  'unavailable',
  'internal',
] as const
export type IpcErrorCode = (typeof ipcErrorCodes)[number]

export interface IpcError {
  code: IpcErrorCode
  message: string
}

export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: IpcError }

/** Request of a stream: the preload picks the id, the main process sends the port back with it. */
export interface StreamOpenRequest {
  streamId: string
  input: unknown
}

/** Messages on a stream's port, main → renderer. */
export type StreamMessage<E> =
  { type: 'data'; data: E } | { type: 'end' } | { type: 'error'; error: IpcError }

/** Messages on a stream's port, renderer → main. */
export type StreamControlMessage = { type: 'cancel' }

/* ---------- Types for both sides ---------- */

type InputOf<E> = E extends { input: infer I extends z.ZodType } ? I : never

export interface StreamHandlers<E> {
  onData: (event: E) => void
  onEnd?: () => void
  onError?: (error: IpcError) => void
}

/** A function on `window.playwerk`, derived from a contract entry. */
export type ClientFunction<E> =
  E extends Procedure<infer I, infer O>
    ? undefined extends z.input<I>
      ? (input?: z.input<I>) => Promise<IpcResult<O>>
      : (input: z.input<I>) => Promise<IpcResult<O>>
    : E extends Stream<infer I, infer Ev>
      ? (input: z.input<I>, handlers: StreamHandlers<Ev>) => () => void
      : never

export type IpcClient = {
  [A in IpcArea]: { [N in keyof IpcContract[A]]: ClientFunction<IpcContract[A][N]> }
}

/** What the preload adds to `window.playwerk` besides the IPC functions. */
export interface PlatformApi {
  files: {
    /** The path of a file or folder dropped onto the window (empty for a dragged-in blob). */
    pathForFile: (file: File) => string
  }
}

/** Passed to stream implementations: send events with `next`. */
export interface StreamSink<E> {
  next: (event: E) => void
}

/** The main-process implementation of a contract entry. */
export type ImplementationFunction<E> =
  E extends Procedure<z.ZodType, infer O>
    ? (input: z.output<InputOf<E>>) => O | Promise<O>
    : E extends Stream<z.ZodType, infer Ev>
      ? (input: z.output<InputOf<E>>, sink: StreamSink<Ev>, signal: AbortSignal) => Promise<void>
      : never

export type IpcImplementation = {
  [A in IpcArea]: { [N in keyof IpcContract[A]]: ImplementationFunction<IpcContract[A][N]> }
}
