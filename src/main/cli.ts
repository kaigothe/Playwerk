/*
 * Entry point of the command line, run by the app's own binary with ELECTRON_RUN_AS_NODE=1:
 *
 *     ELECTRON_RUN_AS_NODE=1 Playwerk out/main/cli.js scan --staged
 *
 * It uses no Electron API: it is plain Node, so it starts quickly and works in a Git hook.
 */
import { runCli } from './secrets/cli-core'

void runCli(process.argv.slice(2), process.cwd()).then(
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
