import {
  compareVersions,
  MIN_ANSIBLE_CORE,
  requiredTools,
  toolNames,
  type EnvironmentReport,
  type ToolName,
  type ToolOrigin,
  type ToolReport,
} from '@shared/bridge/environment'
import type { Controller } from './controller'

/**
 * Removes terminal colour codes. Some tools (ansible-lint) colour their output when the
 * environment asks for it (FORCE_COLOR, CLICOLOR_FORCE), even when no terminal is attached.
 */
export function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex -- the escape character is the point
  return text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
}

/** Extracts the version from the first lines of `<tool> --version`. */
export function parseToolVersion(tool: ToolName, rawOutput: string): string | undefined {
  const output = stripAnsi(rawOutput)
  const pattern =
    tool === 'git'
      ? /git version (\S+)/
      : tool === 'ansible-lint'
        ? /ansible-lint (\d[\w.]*)/
        : // "ansible [core 2.17.1]" – older releases print "ansible 2.9.27" and are not supported.
          /\[core (\d[\w.]*)\]/
  return pattern.exec(output)?.[1]
}

export interface DetectOptions {
  /**
   * Folder searched before PATH, e.g. the `bin` of a venv or pipx installation. Settings (M1-05.5)
   * fill this in; without it only PATH counts.
   */
  binDir?: string
  /** Further folders searched before `binDir` and PATH: the user's own setting. */
  searchDirs?: string[]
  timeoutMs?: number
}

/** First line that says something, shortened; used to explain why a tool is broken. */
function firstLine(text: string): string {
  const line = stripAnsi(text)
    .split('\n')
    .map((part) => part.trim())
    .find((part) => part !== '')
  return line ? (line.length > 200 ? `${line.slice(0, 200)}…` : line) : ''
}

async function originOf(
  controller: Controller,
  path: string,
  binDir: string | undefined,
): Promise<ToolOrigin> {
  if (binDir && path.startsWith(`${binDir.replace(/\/+$/, '')}/`)) return 'managed'
  return (await controller.realPath(path)).includes('/Cellar/') ? 'homebrew' : 'other'
}

/** The first start of a Python tool can take long (bytecode is compiled, caches are built). */
const FIRST_TRY_MS = 15_000
const SECOND_TRY_MS = 60_000

/**
 * Where a tool is: in the folders of the user's setting and of Playwerk's own venv first, then on
 * PATH. The same lookup everywhere, so the app uses the very tool that the environment view shows.
 */
export async function findTool(
  controller: Controller,
  tool: string,
  options: Pick<DetectOptions, 'binDir' | 'searchDirs'>,
): Promise<string | undefined> {
  const dirs = [...(options.searchDirs ?? []), ...(options.binDir ? [options.binDir] : [])]
  for (const dir of dirs) {
    const path = await controller.which(`${dir.replace(/\/+$/, '')}/${tool}`)
    if (path) return path
  }
  return controller.which(tool)
}

async function detectTool(
  controller: Controller,
  tool: ToolName,
  options: DetectOptions,
): Promise<ToolReport> {
  const path = await findTool(controller, tool, options)
  if (!path) return { name: tool, state: 'missing' }

  const origin = await originOf(controller, path, options.binDir)
  const broken = (detail: string): ToolReport => ({
    name: tool,
    state: 'broken',
    path,
    origin,
    detail,
  })

  let output = ''
  let timedOut = false
  for (const timeoutMs of [options.timeoutMs ?? FIRST_TRY_MS, SECOND_TRY_MS]) {
    try {
      const result = await controller.run(path, ['--version'], {
        timeoutMs,
        maxCapturedBytes: 64 * 1024,
      })
      if (result.timedOut) {
        timedOut = true
        continue
      }
      timedOut = false
      if (result.exitCode !== 0) {
        const why = firstLine(result.stderr) || firstLine(result.stdout)
        return broken(`exit code ${result.exitCode ?? 'none'}${why ? `: ${why}` : ''}`)
      }
      output = result.stdout
      break
    } catch (error) {
      return broken(error instanceof Error ? firstLine(error.message) : 'could not be started')
    }
  }
  if (timedOut) return broken(`no answer after ${SECOND_TRY_MS / 1000} seconds`)

  const version = parseToolVersion(tool, output)
  if (!version) return broken(`unexpected output: ${firstLine(output) || 'none'}`)

  const isAnsibleCore = tool.startsWith('ansible') && tool !== 'ansible-lint'
  if (isAnsibleCore && compareVersions(version, MIN_ANSIBLE_CORE) < 0) {
    return { name: tool, state: 'outdated', path, version, origin }
  }
  return { name: tool, state: 'ok', path, version, origin }
}

/** Looks for every tool the bridge uses and checks versions. Never throws. */
export async function detectEnvironment(
  controller: Controller,
  options: DetectOptions = {},
): Promise<EnvironmentReport> {
  const tools = await Promise.all(toolNames.map((tool) => detectTool(controller, tool, options)))
  const ready = requiredTools.every(
    (required) => tools.find((tool) => tool.name === required)?.state === 'ok',
  )
  return { controller: controller.kind, tools, minAnsibleCore: MIN_ANSIBLE_CORE, ready }
}
