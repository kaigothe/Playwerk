import { describe, expect, it } from 'vitest'
import { BEKKO_A8M } from '../../src/main/ai/model'

/*
 * The manifest of the model (sizes and checksums) against what Hugging Face says about the same
 * commit: only the headers are asked for, nothing is downloaded. Skipped without a network.
 */

async function head(path: string): Promise<{ size: number; etag: string } | undefined> {
  try {
    const response = await fetch(`${BEKKO_A8M.baseUrl}/${path}`, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    })
    const size = response.headers.get('x-linked-size') ?? response.headers.get('content-length')
    const etag = response.headers.get('x-linked-etag') ?? response.headers.get('etag') ?? ''
    return size ? { size: Number(size), etag: etag.replace(/"/g, '') } : undefined
  } catch {
    return undefined
  }
}

describe('the model manifest', () => {
  it('has the sizes and, for the large files, the SHA-256 that Hugging Face publishes for this commit', async () => {
    const probe = await head(BEKKO_A8M.files[0]!.path)
    if (!probe) return // no network
    for (const file of BEKKO_A8M.files) {
      const remote = (await head(file.path))!
      expect(remote.size, `${file.path}: size`).toBe(file.bytes)
      // Large files (git LFS) are published with their SHA-256; small ones only with a git hash.
      if (remote.etag.length === 64) expect(remote.etag, `${file.path}: sha256`).toBe(file.sha256)
    }
    expect(probe.etag).toBe(BEKKO_A8M.files[0]!.sha256)
  }, 60_000)
})
