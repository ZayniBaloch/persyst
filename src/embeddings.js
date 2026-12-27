import { initWasmRuntime } from './setup-wasm.js';
import { logInfo } from './text-utils.js';

let extractor = null;
let useFallbackEmbeddings = false;
let modelLoadAttempted = false;

const EMBEDDING_DIMENSIONS = 384;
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

  if (process.env.SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS === '1' || process.env.PERSYST_LIGHTWEIGHT_EMBEDDINGS === '1') {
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
  await loadModel();

  if (useFallbackEmbeddings || !extractor) {
    return generateFallbackEmbedding(text);
  }

  try {
    const output = await extractor(text, {
      pooling: 'mean',     // Average all token embeddings into one vector
      normalize: true      // Normalize to unit length (required for cosine similarity)
    });

    // output.data is already a flat Float32Array from the tensor
    return new Float32Array(output.data);
  } catch (error) {
    useFallbackEmbeddings = true;
    const message = error instanceof Error ? error.message : String(error);
    logInfo(`[scopekeep] Embedding inference failed, using deterministic fallback embeddings (${message})`);
    return generateFallbackEmbedding(text);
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
