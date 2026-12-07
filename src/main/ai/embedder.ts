import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Tokenizer } from '@huggingface/tokenizers'
import * as ort from 'onnxruntime-node'

/*
 * Text → vector with the model, in the process that runs it. A text is cut into tokens, the model
 * gives one vector per token, and the vector of the text is their mean, scaled to length 1 (so that
 * the dot product of two of them is their cosine similarity).
 */

export interface Embedder {
  /** The length of a vector. */
  dimension: number
  embed(text: string): Promise<Float32Array>
  dispose(): Promise<void>
}

/** Longer texts are cut here (module documentation can be long; the start says what it is). */
export const MAX_TOKENS = 512

export async function createEmbedder(dir: string): Promise<Embedder> {
  const [tokenizerJson, tokenizerConfig] = await Promise.all([
    readFile(join(dir, 'tokenizer.json'), 'utf8'),
    readFile(join(dir, 'tokenizer_config.json'), 'utf8'),
  ])
  const tokenizer = new Tokenizer(
    JSON.parse(tokenizerJson) as ConstructorParameters<typeof Tokenizer>[0],
    JSON.parse(tokenizerConfig) as ConstructorParameters<typeof Tokenizer>[1],
  )
  const session = await ort.InferenceSession.create(join(dir, 'onnx/model.onnx'), {
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all',
    // The search must not take the whole computer: two threads are plenty for one short text.
    intraOpNumThreads: 2,
  })
  let dimension = 0

  const embed = async (text: string): Promise<Float32Array> => {
    let ids = tokenizer.encode(text).ids
    // Keep the closing special token when a long text is cut.
    if (ids.length > MAX_TOKENS) ids = [...ids.slice(0, MAX_TOKENS - 1), ids[ids.length - 1]!]
    const input = BigInt64Array.from(ids, (id) => BigInt(id))
    const mask = new BigInt64Array(ids.length).fill(1n)
    const output = await session.run({
      input_ids: new ort.Tensor('int64', input, [1, ids.length]),
      attention_mask: new ort.Tensor('int64', mask, [1, ids.length]),
    })
    const hidden = output['last_hidden_state']!
    const [, length, size] = hidden.dims as [number, number, number]
    const data = hidden.data as Float32Array
    const vector = new Float32Array(size)
    for (let token = 0; token < length; token++)
      for (let d = 0; d < size; d++) vector[d]! += data[token * size + d]! / length
    let norm = 0
    for (const value of vector) norm += value * value
    norm = Math.sqrt(norm) || 1
    for (let d = 0; d < size; d++) vector[d]! /= norm
    dimension = size
    return vector
  }
  // One text to learn the dimension (and to warm the model up).
  await embed('warm up')

  return {
    get dimension() {
      return dimension
    },
    embed,
    async dispose() {
      await session.release()
    },
  }
}
