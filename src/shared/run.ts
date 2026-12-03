import type { AnsibleEvent } from './bridge/events'

/*
 * Running a playbook: what the window asks for, and what comes back while it runs.
 */

export interface RunOptions {
  /** Relative to the project. */
  playbook: string
  /** The inventory (a path in the project); the project's own configuration when left out. */
  source?: string | undefined
  /** Host or group names, separated by commas. */
  limit?: string | undefined
  tags: string[]
  skipTags: string[]
  /** `check` changes nothing and reports what would change. */
  mode: 'check' | 'run'
  /** Show what changes in files (always on in check mode). */
  diff: boolean
  become: boolean
  /** Extra variables as text; they are visible in the process list, so no secrets. */
  extraVars: Record<string, string>
  /** 0 to 4, as `-v` to `-vvvv`. */
  verbosity: number
}

export type RunEvent =
  | { type: 'started'; startedAt: number }
  | { type: 'ansible'; event: AnsibleEvent }
  /** A line of output that is not an event: warnings, tracebacks. */
  | { type: 'raw'; line: string; stream: 'stdout' | 'stderr' }
  | {
      type: 'finished'
      /** Ansible's exit code: 0 ok, 2 a task failed, 4 a host was unreachable, ... */
      exitCode: number | null
      aborted: boolean
      timedOut: boolean
      durationMs: number
    }
  /** The run could not be started. */
  | { type: 'error'; reason: 'busy' | 'ansible-not-found' | 'invalid' | 'failed'; message: string }

export type TagsResult =
  | { status: 'ok'; tags: string[] }
  | { status: 'missing-tool' }
  | { status: 'failed'; message: string }

/** The hosts a run would touch (`ansible-playbook --list-hosts`: honours `--limit` and the `hosts:` of each play). */
export type HostsResult =
  | { status: 'ok'; hosts: string[] }
  | { status: 'missing-tool' }
  | { status: 'failed'; message: string }

/** A short fingerprint of the project's files: it changes when a file is changed, added or removed. */
export interface ProjectFingerprint {
  value: string
  /** The scan stopped at its limit: the fingerprint is of the files seen so far. */
  incomplete: boolean
}
