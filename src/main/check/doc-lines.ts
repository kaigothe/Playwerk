import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Finding } from '@shared/check'
import { docCommentLines } from '@shared/doc-comments'

/*
 * Lines of `#|` documentation are comments for Ansible and for Playwerk's own use. ansible-lint
 * knows nothing of that: it finds the missing space after `#` in every one of them and lines that
 * are too long. Whatever it finds on such a line is left out.
 */

const MAX_BYTES = 2 * 1024 * 1024

/** The text of a project file, or undefined when it cannot be read (or is too big to look at). */
export async function readProjectText(root: string, path: string): Promise<string | undefined> {
  const text = await readFile(join(root, path), 'utf8').catch(() => undefined)
  return text !== undefined && text.length <= MAX_BYTES ? text : undefined
}

/** The findings that are not on a `#|` line. `read` gives the text of a file (relative to the project). */
export async function withoutDocLines(
  findings: Finding[],
  read: (path: string) => Promise<string | undefined>,
): Promise<Finding[]> {
  const paths = [...new Set(findings.filter((f) => /\.ya?ml$/i.test(f.path)).map((f) => f.path))]
  const docLines = new Map<string, Set<number>>()
  await Promise.all(
    paths.map(async (path) => {
      const text = await read(path)
      if (text !== undefined) docLines.set(path, new Set(docCommentLines(text)))
    }),
  )
  return findings.filter((finding) => !docLines.get(finding.path)?.has(finding.line))
}
