import { utilityProcess } from 'electron'
import type { WorkerReply } from './protocol'
import type { WorkerHandle } from './service'

/** Starts the process that runs the model (an Electron utility process on `entry`). */
export function forkAiWorker(entry: string): WorkerHandle {
  const child = utilityProcess.fork(entry, [], { serviceName: 'Playwerk AI' })
  return {
    get pid() {
      return child.pid
    },
    post: (message) => child.postMessage(message),
    onMessage: (listener) => child.on('message', (reply: WorkerReply) => listener(reply)),
    onExit: (listener) => child.on('exit', () => listener()),
    kill: () => void child.kill(),
  }
}
