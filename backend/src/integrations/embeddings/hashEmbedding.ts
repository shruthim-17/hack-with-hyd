/**
 * Deterministic, offline embeddings (spec §2 AI): hashed word unigrams/bigrams + character
 * trigrams, signed feature hashing (FNV-1a), L2-normalised. Used by the local memory fallback.
 */
export interface EmbeddingProvider {
  readonly name: string;
  readonly model: string;
  readonly version: string;
  readonly dimensions: number;
  embed(text: string): Promise<number[]>;
}

export const HASH_EMBEDDING_DIMENSIONS = 512;

function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Normalise volatile tokens (ids, numbers, hex, uuids) so similar incidents embed close together. */
export function normaliseForEmbedding(text: string): string {
  return text
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ' uuid ')
    .replace(/\b[0-9a-f]{16,}\b/g, ' hexid ')
    .replace(/\d+(\.\d+)?/g, ' num ')
    .replace(/[^a-z_\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function hashEmbed(text: string, dimensions = HASH_EMBEDDING_DIMENSIONS): number[] {
  const vec = new Array<number>(dimensions).fill(0);
  const norm = normaliseForEmbedding(text);
  if (!norm) return vec;
  const words = norm.split(' ').filter((w) => w.length > 1);
  const add = (feature: string, weight: number): void => {
    const h = fnv1a(feature);
    const idx = h % dimensions;
    const sign = (h >>> 31) & 1 ? -1 : 1;
    vec[idx] = (vec[idx] ?? 0) + sign * weight;
  };
  for (let i = 0; i < words.length; i++) {
    const w = words[i] as string;
    add(`w:${w}`, 1);
    const next = words[i + 1];
    if (next) add(`b:${w}_${next}`, 0.7);
    const padded = `#${w}#`;
    for (let j = 0; j + 3 <= padded.length; j++) add(`c:${padded.slice(j, j + 3)}`, 0.25);
  }
  let mag = 0;
  for (const v of vec) mag += v * v;
  mag = Math.sqrt(mag);
  return mag === 0 ? vec : vec.map((v) => v / mag);
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    ma += x * x;
    mb += y * y;
  }
  if (ma === 0 || mb === 0) return 0;
  const s = dot / (Math.sqrt(ma) * Math.sqrt(mb));
  return Math.max(-1, Math.min(1, s));
}

export class HashEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'hash';
  readonly model = 'hash-ngram';
  readonly version = 'v1';
  constructor(readonly dimensions = HASH_EMBEDDING_DIMENSIONS) {}
  async embed(text: string): Promise<number[]> {
    return hashEmbed(text, this.dimensions);
  }
}
