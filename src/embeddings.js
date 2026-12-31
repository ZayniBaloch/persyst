import { initWasmRuntime } from './setup-wasm.js';
import { logInfo } from './text-utils.js';
import { isEnvEnabled } from './env.js';

let extractor = null;
let useFallbackEmbeddings = false;
let modelLoadAttempted = false;

const EMBEDDING_DIMENSIONS = 384;
const EMBEDDING_CACHE_MAX = 512;
const embeddingCache = new Map();

function getCachedEmbedding(key) {
  const cached = embeddingCache.get(key);
  if (!cached) return null;
  embeddingCache.delete(key);
  embeddingCache.set(key, cached);
  return cached;
}

function setCachedEmbedding(key, vec) {
  if (embeddingCache.has(key)) {
    embeddingCache.delete(key);
  } else if (embeddingCache.size >= EMBEDDING_CACHE_MAX) {
    const oldest = embeddingCache.keys().next().value;
    embeddingCache.delete(oldest);
  }
  embeddingCache.set(key, vec);
}

export function clearEmbeddingCache() {
  embeddingCache.clear();
}
const SYNONYM_MAP = new Map([
  ['night', 'dark'],
  ['theme', 'mode'],
  ['colour', 'color'],
  ['colours', 'colors']
]);

export const EMBED_DIM = 384;

async function loadModel() {
  if (extractor || useFallbackEmbeddings || modelLoadAttempted) return;
  modelLoadAttempted = true;

  if (isEnvEnabled('SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS')) {
    useFallbackEmbeddings = true;
    logInfo('[scopekeep] Lightweight deterministic embeddings enabled via env.');
    return;
  }

  logInfo('[scopekeep] Loading optional semantic embedding model...');
  try {
    await initWasmRuntime();
    const { env, pipeline } = await import('@huggingface/transformers');
    if (env) env.useWasmCache = false;
    extractor = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');
    logInfo('[scopekeep] Embedding model loaded ✓');
  } catch (error) {
    useFallbackEmbeddings = true;
    const message = error instanceof Error ? error.message : String(error);
    logInfo(`[scopekeep] Semantic embeddings not installed; using lightweight deterministic embeddings. For semantic search: npm install @huggingface/transformers (${message})`);
  }
}

function hashToken(token) {
  let h = 2166136261;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function normalizeToken(token) {
  const lower = token.toLowerCase();
  return SYNONYM_MAP.get(lower) || lower;
}

function generateFallbackEmbedding(text) {
  const vec = new Float32Array(EMBEDDING_DIMENSIONS);
  const tokens = String(text)
    .toLowerCase()
    .split(/[^a-z0-9]+/g)
    .filter(Boolean)
    .map(normalizeToken);

  if (tokens.length === 0) {
    return vec;
  }

  for (const token of tokens) {
    const idx = hashToken(token) % EMBEDDING_DIMENSIONS;
    vec[idx] += 1;
  }

  let norm = 0;
  for (let i = 0; i < vec.length; i++) {
    norm += vec[i] * vec[i];
  }
  norm = Math.sqrt(norm);

  if (norm > 0) {
    for (let i = 0; i < vec.length; i++) {
      vec[i] /= norm;
    }
  }

  return vec;
}

export async function generateEmbedding(text) {
  const key = String(text ?? '');
  const cached = getCachedEmbedding(key);
  if (cached) return cached;

  await loadModel();

  if (useFallbackEmbeddings || !extractor) {
    const vec = generateFallbackEmbedding(key);
    setCachedEmbedding(key, vec);
    return vec;
  }

  try {
    const output = await extractor(key, {
      pooling: 'mean',     // Average all token embeddings into one vector
      normalize: true      // Normalize to unit length (required for cosine similarity)
    });

    // output.data is already a flat Float32Array from the tensor
    const vec = new Float32Array(output.data);
    setCachedEmbedding(key, vec);
    return vec;
  } catch (error) {
    useFallbackEmbeddings = true;
    const message = error instanceof Error ? error.message : String(error);
    logInfo(`[scopekeep] Embedding inference failed, using deterministic fallback embeddings (${message})`);
    const vec = generateFallbackEmbedding(key);
    setCachedEmbedding(key, vec);
    return vec;
  }
}

/**
 * Generate embeddings for a batch of strings, reusing cached vectors and
 * batching transformer inference when the optional semantic model is loaded (#125).
 * @param {string[]} texts
 * @returns {Promise<Float32Array[]>}
 */
export async function generateEmbeddingsBatch(texts) {
  if (!Array.isArray(texts) || texts.length === 0) return [];
  const keys = texts.map(t => String(t ?? ''));
  const results = new Array(keys.length);
  const missingIndices = [];
  const missingTexts = [];

  for (let i = 0; i < keys.length; i++) {
    const cached = getCachedEmbedding(keys[i]);
    if (cached) {
      results[i] = cached;
    } else {
      missingIndices.push(i);
      missingTexts.push(keys[i]);
    }
  }

  if (missingIndices.length === 0) return results;

  await loadModel();

  if (useFallbackEmbeddings || !extractor) {
    for (let j = 0; j < missingIndices.length; j++) {
      const idx = missingIndices[j];
      const vec = generateFallbackEmbedding(missingTexts[j]);
      setCachedEmbedding(missingTexts[j], vec);
      results[idx] = vec;
    }
    return results;
  }

  try {
    const output = await extractor(missingTexts, {
      pooling: 'mean',
      normalize: true
    });
    const data = output.data;
    for (let j = 0; j < missingIndices.length; j++) {
      const idx = missingIndices[j];
      const slice = new Float32Array(EMBEDDING_DIMENSIONS);
      const offset = j * EMBEDDING_DIMENSIONS;
      for (let d = 0; d < EMBEDDING_DIMENSIONS; d++) {
        slice[d] = data[offset + d];
      }
      setCachedEmbedding(missingTexts[j], slice);
      results[idx] = slice;
    }
    return results;
  } catch (error) {
    useFallbackEmbeddings = true;
    const message = error instanceof Error ? error.message : String(error);
    logInfo(`[scopekeep] Batch embedding inference failed, using deterministic fallback embeddings (${message})`);
    for (let j = 0; j < missingIndices.length; j++) {
      const idx = missingIndices[j];
      const vec = generateFallbackEmbedding(missingTexts[j]);
      setCachedEmbedding(missingTexts[j], vec);
      results[idx] = vec;
    }
    return results;
  }
}

export function embeddingsStatus() {
  return {
    mode: extractor ? 'semantic' : 'lightweight',
    semantic_installed: Boolean(extractor),
    dimensions: EMBED_DIM,
    opt_in: 'npm install @huggingface/transformers'
  };
}
