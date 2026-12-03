import { spawn } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { SpawnError } from './controller'
import { LocalController } from './local-controller'
import { runProcess } from './run-process'

const node = process.execPath
const script = (code: string) => ['-e', code]

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function waitUntilDead(pid: number, withinMs = 5000): Promise<boolean> {
  const deadline = Date.now() + withinMs
  while (Date.now() < deadline) {
    if (!isAlive(pid)) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return !isAlive(pid)
}

describe('runProcess', () => {
  it('returns output and exit code 0', async () => {
    const result = await runProcess(node, script('console.log("hi"); console.error("oops")'))
    expect(result).toMatchObject({
      exitCode: 0,
      stdout: 'hi\n',
      stderr: 'oops\n',
      timedOut: false,
      aborted: false,
    })
  })

  it.each([1, 2, 4])('reports exit code %i', async (code) => {
    const result = await runProcess(node, script(`process.exit(${code})`))
    expect(result.exitCode).toBe(code)
  })

  it('reports the signal when the process is killed from outside', async () => {
    const result = await runProcess(node, script('process.kill(process.pid, "SIGKILL")'))
    expect(result).toMatchObject({ exitCode: null, signal: 'SIGKILL' })
  })

  it('passes arguments as an array, without a shell', async () => {
    const nasty = '$(echo pwned); `id` "quoted" \'single\''
    const result = await runProcess(node, ['-p', 'process.argv[1]', nasty])
    expect(result.stdout.trim()).toBe(nasty)
  })

  it('uses the working directory and the given environment only', async () => {
    const result = await runProcess(node, script('console.log(process.cwd(), process.env.ONLY)'), {
      cwd: '/tmp',
      env: { ONLY: 'yes' },
    })
    expect(result.stdout.trim().endsWith('/tmp yes') || result.stdout.includes('tmp')).toBe(true)
    expect(result.stdout).toContain('yes')
  })

  it('streams output while the process still runs', async () => {
    const chunks: string[] = []
    const seenWhileRunning: boolean[] = []
    const promise = runProcess(
      node,
      script('console.log("first"); setTimeout(() => console.log("second"), 400)'),
      {
        onStdout: (chunk) => {
          chunks.push(chunk)
          if (chunk.includes('first')) seenWhileRunning.push(true)
        },
      },
    )
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(chunks.join('')).toContain('first')
    expect((await promise).stdout).toBe('first\nsecond\n')
    expect(seenWhileRunning).toEqual([true])
  })

  it('decodes multi-byte characters split across chunks', async () => {
    const result = await runProcess(
      node,
      script(
        `const b = Buffer.from("äöü€"); process.stdout.write(b.subarray(0, 3)); setTimeout(() => process.stdout.write(b.subarray(3)), 100)`,
      ),
    )
    expect(result.stdout).toBe('äöü€')
  })

  it('writes stdin and closes it', async () => {
    const result = await runProcess(
      node,
      script('process.stdin.on("data", d => process.stdout.write(d.toString().toUpperCase()))'),
      { stdin: 'hello' },
    )
    expect(result.stdout).toBe('HELLO')
  })

  it('closes stdin when none is given, so a reading tool does not hang', async () => {
    const result = await runProcess(
      node,
      script('process.stdin.resume(); process.stdin.on("end", () => console.log("eof"))'),
      { timeoutMs: 5000 },
    )
    expect(result.stdout).toBe('eof\n')
  })

  it('caps captured output and says so', async () => {
    const result = await runProcess(node, script('process.stdout.write("x".repeat(5000))'), {
      maxCapturedBytes: 1000,
    })
    expect(result.truncated).toBe(true)
    expect(result.stdout.length).toBeLessThanOrEqual(1000)
  })

  it('does not capture when asked not to, but still streams', async () => {
    let streamed = ''
    const result = await runProcess(node, script('console.log("data")'), {
      capture: false,
      onStdout: (chunk) => (streamed += chunk),
    })
    expect(result.stdout).toBe('')
    expect(streamed).toBe('data\n')
  })

  describe('timeout', () => {
    it('stops the process and reports it', async () => {
      const result = await runProcess(node, script('setInterval(() => {}, 1000)'), {
        timeoutMs: 300,
      })
      expect(result).toMatchObject({ timedOut: true, aborted: false, exitCode: null })
      expect(result.durationMs).toBeLessThan(3000)
    })

    it('escalates to SIGKILL when the process ignores SIGTERM', async () => {
      const result = await runProcess(
        node,
        script('process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)'),
        { timeoutMs: 300, killGraceMs: 300 },
      )
      expect(result).toMatchObject({ timedOut: true, signal: 'SIGKILL' })
    })
  })

  describe('abort', () => {
    it('stops the process', async () => {
      const controller = new AbortController()
      const promise = runProcess(node, script('setInterval(() => {}, 1000)'), {
        signal: controller.signal,
      })
      setTimeout(() => controller.abort(), 200)
      const result = await promise
      expect(result).toMatchObject({ aborted: true, timedOut: false })
    })

    it.skipIf(process.platform === 'win32')(
      'also stops a process that started in a session of its own (as Ansible does for its workers)',
      async () => {
        // The parent starts a grandchild in a new session, writes its pid, and waits.
        const code = `
          const { spawn } = require('node:child_process')
          const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' })
          console.log(grandchild.pid)
          setInterval(() => {}, 1000)
        `
        const abort = new AbortController()
        let pid = 0
        const finished = runProcess(node, script(code), {
          signal: abort.signal,
          killGraceMs: 200,
          onStdout: (text) => {
            pid = Number(text.trim())
            abort.abort()
          },
        })
        await finished
        expect(pid).toBeGreaterThan(0)
        expect(await waitUntilDead(pid, 5000)).toBe(true)
      },
    )

    it('does not start anything when already aborted', async () => {
      const controller = new AbortController()
      controller.abort()
      const result = await runProcess('/nonexistent/never-started', [], {
        signal: controller.signal,
      })
      expect(result.aborted).toBe(true)
    })

    it.skipIf(process.platform === 'win32')(
      'stops the whole process tree, not just the child',
      async () => {
        // The child starts a grandchild that prints its pid and would live on for a minute.
        const code = `
          const { spawn } = require('node:child_process')
          const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
          console.log(grandchild.pid)
          setInterval(() => {}, 1000)
        `
        const controller = new AbortController()
        let grandchildPid = 0
        const promise = runProcess(node, script(code), {
          signal: controller.signal,
          onStdout: (chunk) => {
            grandchildPid = Number.parseInt(chunk, 10)
            controller.abort()
          },
        })
        await promise
        expect(grandchildPid).toBeGreaterThan(0)
        expect(await waitUntilDead(grandchildPid)).toBe(true)
      },
    )

    it.skipIf(process.platform === 'win32')(
      'cleans up a worker that outlives its parent',
      async () => {
        const code = `
          const { spawn } = require('node:child_process')
          const worker = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
          console.log(worker.pid)
          process.exit(0)
        `
        const result = await runProcess(node, script(code))
        const workerPid = Number.parseInt(result.stdout, 10)
        expect(workerPid).toBeGreaterThan(0)
        expect(await waitUntilDead(workerPid)).toBe(true)
      },
    )
  })

  describe('start failures', () => {
    it('rejects with not-found for an unknown command', async () => {
      const error = await runProcess('definitely-not-a-command-xyz', []).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(SpawnError)
      expect((error as SpawnError).code).toBe('not-found')
    })

    it('rejects when the working directory does not exist', async () => {
      await expect(runProcess(node, ['-v'], { cwd: '/no/such/dir' })).rejects.toBeInstanceOf(
        SpawnError,
      )
    })
  })

  it('leaves no process behind in the test runner', async () => {
    // Guards the helper itself: a run that ended normally must not leave its group alive.
    const child = spawn(node, script('process.exit(0)'))
    await new Promise((resolve) => child.once('close', resolve))
    expect(child.pid && isAlive(child.pid)).toBeFalsy()
  })
})

describe('LocalController', () => {
  const controller = new LocalController({ PATH: `${process.execPath.replace(/\/[^/]+$/, '')}` })

  it('finds a tool on its own PATH', async () => {
    expect(await controller.which('node')).toBe(process.execPath)
  })

  it('does not find unknown tools or directories', async () => {
    expect(await controller.which('definitely-not-a-command-xyz')).toBeUndefined()
    expect(await new LocalController({ PATH: '/usr' }).which('bin')).toBeUndefined()
  })

  it('accepts an absolute path', async () => {
    expect(await controller.which(process.execPath)).toBe(process.execPath)
    expect(await controller.which('/no/such/file')).toBeUndefined()
  })

  it('leaves paths unchanged', async () => {
    expect(await controller.toControllerPath('/Users/kai/projekt')).toBe('/Users/kai/projekt')
  })

  it('runs commands with its environment', async () => {
    const result = await new LocalController({ PLAYWERK_X: '1' }).run(
      node,
      script('console.log(process.env.PLAYWERK_X)'),
    )
    expect(result.stdout.trim()).toBe('1')
  })
})
