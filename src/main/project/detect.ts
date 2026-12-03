import { stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { ProjectFacts, ProjectInfo } from '@shared/project'
import { readProjectConfig } from './config'

/** Places where an inventory usually is, relative to the project folder. */
const INVENTORY_CANDIDATES = [
  'inventory',
  'inventories',
  'inventory.yml',
  'inventory.yaml',
  'inventory.ini',
  'hosts',
  'hosts.yml',
  'hosts.yaml',
  'hosts.ini',
]

async function exists(path: string, kind: 'file' | 'directory'): Promise<boolean> {
  try {
    const info = await stat(path)
    return kind === 'file' ? info.isFile() : info.isDirectory()
  } catch {
    return false
  }
}

async function anyKind(path: string): Promise<boolean> {
  return (await exists(path, 'file')) || (await exists(path, 'directory'))
}

export async function detectFacts(folder: string): Promise<ProjectFacts> {
  const [hasAnsibleCfg, hasPlaybooksDir, hasRolesDir, hasCollectionsRequirements, found] =
    await Promise.all([
      exists(join(folder, 'ansible.cfg'), 'file'),
      exists(join(folder, 'playbooks'), 'directory'),
      exists(join(folder, 'roles'), 'directory'),
      exists(join(folder, 'collections', 'requirements.yml'), 'file'),
      Promise.all(
        INVENTORY_CANDIDATES.map(async (name) => ((await anyKind(join(folder, name))) ? name : '')),
      ),
    ])

  return {
    hasAnsibleCfg,
    inventories: found.filter((name) => name !== ''),
    hasPlaybooksDir,
    hasRolesDir,
    hasCollectionsRequirements,
  }
}

/** True when the path is an existing folder. */
export function isDirectory(path: string): Promise<boolean> {
  return exists(path, 'directory')
}

/**
 * Looks at a folder and reports what it is: whether it looks like an Ansible project, and what
 * `.playwerk/project.json` says. Reads only; never changes anything and never fails because the folder
 * is "wrong": a folder without Ansible content just gets `looksLikeAnsible: false`.
 */
export async function detectProject(folder: string): Promise<ProjectInfo> {
  const [facts, config] = await Promise.all([detectFacts(folder), readProjectConfig(folder)])
  const looksLikeAnsible =
    facts.hasAnsibleCfg ||
    facts.inventories.length > 0 ||
    facts.hasPlaybooksDir ||
    facts.hasRolesDir ||
    facts.hasCollectionsRequirements ||
    config.status !== 'none'

  return {
    path: folder,
    name: basename(folder) || folder,
    looksLikeAnsible,
    facts,
    config,
  }
}
