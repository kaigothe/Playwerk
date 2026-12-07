/*
 * The model of the AI search: which files, from where, and how to tell that they are the right
 * ones. The files are fixed by a commit of the model's repository and by their SHA-256, so that
 * what is downloaded can be checked and never changes under us.
 */

export interface ModelFile {
  /** Path in the repository and in the folder of the model. */
  path: string
  bytes: number
  sha256: string
}

export interface ModelManifest {
  id: string
  /** Where the files come from: `<base>/<path>`. */
  baseUrl: string
  license: string
  /** Length of a vector the model gives. */
  dimension: number
  files: readonly ModelFile[]
}

const REPOSITORY = 'hotchpotch/bekko-embedding-v1-a8m'
const REVISION = 'c721113d59a1d91b447450324f51c4b3332c924a'

/**
 * bekko-embedding-v1-a8m (MIT licence, 384 dimensions, 100+ languages): chosen by Kai on 2026-12-07
 * (see docs/DECISIONS.md). The ONNX file's hash is the one Hugging Face publishes (`x-linked-etag`).
 */
export const BEKKO_A8M: ModelManifest = {
  id: 'bekko-embedding-v1-a8m',
  baseUrl: `https://huggingface.co/${REPOSITORY}/resolve/${REVISION}`,
  license: 'MIT',
  dimension: 384,
  files: [
    {
      path: 'onnx/model.onnx',
      bytes: 130_099_079,
      sha256: '96d8cc6199e96357b21b2fb12f6d7ffd2d4abc7b182fe94b5468fbd6dc819af7',
    },
    {
      path: 'tokenizer.json',
      bytes: 34_363_442,
      sha256: '8bd47075711f75a143d1b78e01a41cc65c1c591b00d3cfeffc23db07adce1392',
    },
    {
      path: 'tokenizer_config.json',
      bytes: 46_634,
      sha256: '2ee40d1066ac855e1ea38ac422dbe1f3ddf84c9d415e79272adce569668f3de4',
    },
    {
      path: 'config.json',
      bytes: 1_207,
      sha256: '950f344b034bb96a6ac3da045b1cd5ba037c08d8e4978471d407324622f8878e',
    },
  ],
}

export const totalBytes = (manifest: ModelManifest): number =>
  manifest.files.reduce((sum, file) => sum + file.bytes, 0)
