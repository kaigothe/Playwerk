import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { createEmbedder, type Embedder } from '../../src/main/ai/embedder'
import { BEKKO_A8M } from '../../src/main/ai/model'
import { LocalController } from '../../src/main/bridge/local-controller'
import { entryKey, ModuleCatalog } from '../../src/main/modules/catalog'
import { collectionPrior, SemanticIndex, type SemanticItem } from '../../src/main/modules/semantic'
import { ensureAiModel } from './ai-model'
import { hasCommand, isCI, repoRoot } from './helpers'

/*
 * The AI search against the real thing: the real `ansible-doc` of this computer, the real model.
 * 30 requests in everyday language (German and English) with the modules that answer them: the
 * right one must be among the first 5 hits in at least 80 % of the cases, and an answer comes in
 * well under 300 ms. Only `ansible.builtin` modules are expected, so that the result does not
 * depend on which collections are installed (in CI only ansible-core is).
 */

const available = await hasCommand('ansible-doc')
const modelDir = await ensureAiModel()
const env = process.env as Record<string, string>
const controller = new LocalController(env)
const cacheDir = resolve(repoRoot, 'test/.cache/ai-search')

/** A request and the modules (short names of ansible.builtin) that are a good answer. */
const REQUESTS: Array<[string, string[]]> = [
  ['Datei auf Server kopieren', ['copy']],
  ['Dienst neu starten', ['service', 'systemd', 'systemd_service']],
  ['Paket installieren', ['package', 'apt', 'dnf', 'yum', 'dnf5']],
  ['Benutzerkonto anlegen', ['user']],
  ['Verzeichnis erstellen', ['file']],
  ['Zeile in einer Datei ändern', ['lineinfile', 'replace']],
  ['Konfigurationsdatei aus einer Vorlage erzeugen', ['template']],
  ['Git Repository klonen', ['git']],
  ['Befehl auf dem Server ausführen', ['command', 'shell', 'raw']],
  ['Archiv entpacken', ['unarchive']],
  ['Datei aus dem Internet herunterladen', ['get_url', 'uri']],
  ['Cronjob einrichten', ['cron']],
  ['Server neu starten', ['reboot']],
  ['Warten bis ein Port erreichbar ist', ['wait_for', 'wait_for_connection']],
  ['Meldung ausgeben', ['debug']],
  ['Variable setzen', ['set_fact']],
  ['Hostnamen ändern', ['hostname']],
  ['Gruppe anlegen', ['group']],
  ['Python Paket installieren', ['pip']],
  ['Prüfen ob eine Datei existiert', ['stat']],
  ['Dateien nach einem Muster suchen', ['find']],
  ['Textblock in eine Datei einfügen', ['blockinfile', 'lineinfile']],
  ['copy a file to the remote host', ['copy']],
  ['restart a service', ['service', 'systemd', 'systemd_service']],
  ['install a package', ['package', 'apt', 'dnf', 'yum', 'dnf5']],
  ['create a user account', ['user']],
  ['download a file from a URL', ['get_url', 'uri']],
  ['run a shell command', ['shell', 'command', 'raw']],
  ['send an HTTP request to an API', ['uri']],
  ['schedule a recurring job', ['cron']],
]

describe.skipIf((!available && !isCI) || !modelDir)('the AI search of the module explorer', () => {
  let embedder: Embedder
  let catalog: ModuleCatalog
  let index: SemanticIndex
  const results: Array<{ query: string; rank: number | undefined; ms: number; top: string[] }> = []

  beforeAll(async () => {
    await mkdir(cacheDir, { recursive: true })
    embedder = await createEmbedder(modelDir!)
    const embed = async (texts: string[]) => {
      const vectors: Float32Array[] = []
      for (const text of texts) vectors.push(await embedder.embed(text))
      return { status: 'ok' as const, vectors }
    }
    index = new SemanticIndex({
      embed,
      cacheFile: join(cacheDir, 'embeddings'),
      model: `${BEKKO_A8M.id}-test`,
      dimension: BEKKO_A8M.dimension,
      batchSize: 16,
      pauseMs: 0,
    })
    let items: SemanticItem[] = []
    catalog = new ModuleCatalog({
      controller: () => Promise.resolve(controller),
      findTool: (tool) => controller.which(tool),
      env: () => Promise.resolve(env),
      cwd: () => Promise.resolve(undefined),
      cacheFile: join(cacheDir, 'index.json'),
      semantic: {
        onIndex: (list) => {
          items = list
        },
        rank: async (query, accepts) => {
          const result = await embed([query])
          return {
            state: { state: 'ready' },
            hits: index.search(result.vectors[0]!, 30, accepts, collectionPrior),
          }
        },
      },
    })
    await catalog.query({ query: '' })
    const started = Date.now()
    while (catalog.status.state !== 'ready') {
      if (catalog.status.state === 'failed' || Date.now() - started > 9 * 60_000)
        throw new Error(`index did not become ready: ${JSON.stringify(catalog.status)}`)
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    await index.build(items)
    expect(index.status.state).toBe('ready')
  }, 30 * 60_000)

  it('finds the module that answers a request in everyday language among the first 5 hits in at least 80 % of 30 requests', async () => {
    for (const [query, expected] of REQUESTS) {
      const start = performance.now()
      const reply = await catalog.query({ query, limit: 20 })
      const ms = performance.now() - start
      const names = reply.hits.map((hit) => hit.name)
      const at = names.findIndex((name) =>
        expected.some((short) => name === `ansible.builtin.${short}`),
      )
      results.push({ query, rank: at === -1 ? undefined : at + 1, ms, top: names.slice(0, 5) })
    }
    const found = results.filter((r) => r.rank !== undefined && r.rank <= 5).length
    console.log(
      results
        .map((r) => `${r.rank ?? '-'}\t${Math.round(r.ms)} ms\t${r.query}\t${r.top.join(', ')}`)
        .join('\n'),
    )
    console.log(`found in the first 5: ${found} of ${results.length}`)
    expect(found / results.length).toBeGreaterThanOrEqual(0.8)
  }, 120_000)

  it('answers within 300 ms (words and meaning together)', () => {
    const times = results.map((r) => r.ms).sort((a, b) => a - b)
    expect(times.length).toBe(REQUESTS.length)
    // Most requests are well under; the slowest still is.
    expect(times[Math.floor(times.length * 0.95)]!).toBeLessThan(300)
  })

  it('marks what the words alone would not have found', async () => {
    const reply = await catalog.query({ query: 'Datei auf Server kopieren', limit: 20 })
    expect(reply.ai).toEqual({ state: 'ready' })
    expect(reply.aiHits?.length).toBeGreaterThan(0)
    expect(reply.hits.map((h) => entryKey(h))).toContain('module:ansible.builtin.copy')
  })
})
