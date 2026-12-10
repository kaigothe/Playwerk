import { basename } from 'node:path'
import { exportDocs } from './export'
import type { DocLanguage } from '@shared/docs-export/render'

const USAGE = `Usage: playwerk docs [--readme] [--html] [--out <folder>] [--lang de|en] [--check]

Writes the documentation of the project in the current folder:
  --readme   bring the README of each role up to date (the part between
             <!-- playwerk:start --> and <!-- playwerk:end -->; the rest is left alone)
  --html     write an HTML overview (default folder: docs/html)
  --out      folder of the HTML overview
  --lang     language of the generated text (default: de)
  --check    write nothing; exit with 1 when something would change (for CI)
Without --readme and --html both are written.`

interface CliResult {
  exitCode: number
  stdout: string
  stderr: string
}

/** `playwerk docs …`: pure Node, no Electron; also used in CI pipelines. */
export async function runDocsCli(argv: string[], cwd: string): Promise<CliResult> {
  let readme = false
  let html = false
  let check = false
  let out: string | undefined
  let language: DocLanguage = 'de'
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--help' || arg === '-h') return { exitCode: 0, stdout: `${USAGE}\n`, stderr: '' }
    else if (arg === '--readme') readme = true
    else if (arg === '--html') html = true
    else if (arg === '--check') check = true
    else if (arg === '--out') out = argv[++i]
    else if (arg === '--lang') {
      const value = argv[++i]
      if (value !== 'de' && value !== 'en')
        return { exitCode: 2, stdout: '', stderr: `--lang needs de or en.\n\n${USAGE}\n` }
      language = value
    } else return { exitCode: 2, stdout: '', stderr: `Unknown option "${arg}".\n\n${USAGE}\n` }
  }
  if (argv.includes('--out') && (out === undefined || out.startsWith('-')))
    return { exitCode: 2, stdout: '', stderr: `--out needs a folder.\n\n${USAGE}\n` }
  if (!readme && !html) readme = html = true

  const result = await exportDocs(cwd, basename(cwd) || 'project', {
    readme,
    html,
    language,
    check,
    ...(out !== undefined && { outDir: out }),
  })
  const changed = [...result.readmes, ...result.html]
  const verb = check ? 'would change' : 'written'
  const stdout =
    changed.length === 0
      ? 'Documentation is up to date.\n'
      : `${changed.map((path) => `${verb}: ${path}`).join('\n')}\n`
  return { exitCode: check && changed.length > 0 ? 1 : 0, stdout, stderr: '' }
}
