import { execFile } from 'node:child_process'

/** Whether `docker` answers within a few seconds (Molecule's driver); false when missing or stuck. */
export function dockerAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('docker', ['--version'], { timeout: 5000, windowsHide: true }, (error) =>
      resolve(error === null),
    )
  })
}
