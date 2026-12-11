import { cp, mkdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

const NAME = 'Playwerk-Beispielprojekt'

/**
 * Copies the example project into `parent` under a name that is free (`…-2`, `…-3`, …), so a copy
 * the user already changed is never overwritten. Returns the folder of the copy.
 */
export async function copyExampleProject(source: string, parent: string): Promise<string> {
  await mkdir(parent, { recursive: true })
  for (let n = 1; n < 1000; n++) {
    const target = join(parent, n === 1 ? NAME : `${NAME}-${n}`)
    const taken = await stat(target).then(
      () => true,
      () => false,
    )
    if (taken) continue
    await cp(source, target, { recursive: true, errorOnExist: true, force: false })
    return target
  }
  throw new Error('No free name for the example project.')
}
