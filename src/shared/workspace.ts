/*
 * Types for the file tree and the Git status of the open project, shared by the main process
 * and the renderer. All paths are relative to the project folder and use `/`.
 */

/** What Playwerk makes of a file or folder in an Ansible project; decides its icon. */
export type EntryKind =
  'playbook' | 'inventory' | 'role' | 'vault' | 'template' | 'config' | 'directory' | 'file'

export interface FileEntry {
  /** Path relative to the project folder; `/` separated. */
  path: string
  name: string
  isDirectory: boolean
  /** A symbolic link: shown, but never followed (it could lead out of the project). */
  isSymlink: boolean
  kind: EntryKind
}

export interface DirectoryListing {
  /** The folder that was listed; empty for the project folder itself. */
  dir: string
  entries: FileEntry[]
  /** The folder has more entries than are shown. */
  truncated: boolean
}

export type GitFileState =
  'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'ignored' | 'conflicted'

export interface GitStatus {
  /** False when the project is not in a Git repository, or Git is not installed. Not an error. */
  isRepo: boolean
  /** Name of the branch; undefined while HEAD is detached or no commit exists yet. */
  branch?: string
  /** HEAD is detached; `branch` then is the short commit id. */
  detached?: boolean
  upstream?: string
  ahead?: number
  behind?: number
  /** State per file, by path. A folder that is wholly untracked or ignored is listed with `/`. */
  files: Record<string, GitFileState>
  /** Every folder that has a changed file somewhere below it (not ignored ones). */
  dirtyDirs: string[]
}

/** Message of the stream that tells the window that something in the project changed. */
export type WorkspaceChange = { type: 'changed' }

export const MAX_ENTRIES_PER_DIRECTORY = 5000

/** Folders that are neither shown nor watched: large, generated, or Git's own. */
export const HIDDEN_DIRECTORIES = ['.git', 'node_modules', '.venv'] as const

/* ---------- File content, for the editor ---------- */

/** Files above this size are not opened in the editor. */
export const MAX_EDITABLE_BYTES = 5 * 1024 * 1024

export interface FileStat {
  /** Modification time in ms; compared to find out whether a file changed behind the editor's back. */
  mtimeMs: number
  size: number
}

export type FileContent =
  | (FileStat & {
      kind: 'text'
      content: string
      /** The file starts with a byte order mark; it is kept when the file is saved. */
      bom: boolean
    })
  /** Encrypted with Ansible Vault: never shown as text. The content is not sent. */
  | (FileStat & { kind: 'vault' })
  /** Not text (binary data, or not valid UTF-8). */
  | (FileStat & { kind: 'binary' })
  | (FileStat & { kind: 'too-large' })
