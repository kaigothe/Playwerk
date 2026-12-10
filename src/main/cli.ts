/*
 * Entry point of the command line, run by the app's own binary with ELECTRON_RUN_AS_NODE=1:
 *
 *     ELECTRON_RUN_AS_NODE=1 Playwerk out/main/cli.js scan --staged
 *     ELECTRON_RUN_AS_NODE=1 Playwerk out/main/cli.js docs --check
 *
 * It uses no Electron API: it is plain Node, so it starts quickly and works in a Git hook.
 */
import { runDocsCli } from './docs-export/cli'
import { runCli } from './secrets/cli-core'

const argv = process.argv.slice(2)
const run =
  argv[0] === 'docs' ? runDocsCli(argv.slice(1), process.cwd()) : runCli(argv, process.cwd())

void run.then(
  (result) => {
    if (result.stdout) process.stdout.write(result.stdout)
    if (result.stderr) process.stderr.write(result.stderr)
    process.exitCode = result.exitCode
  },
  (error: unknown) => {
    process.stderr.write(`playwerk: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 2
  },
)
