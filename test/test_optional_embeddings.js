import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'fs';
import { generateEmbedding, embeddingsStatus, EMBED_DIM } from '../src/embeddings.js';

test('transformers is optional peer, not a default dependency', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.dependencies['@huggingface/transformers'], undefined);
  assert.equal(pkg.peerDependenciesMeta['@huggingface/transformers'].optional, true);
});

test('embeddings work without semantic package (lightweight mode)', async () => {
  process.env.SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS = '1';
  const vec = await generateEmbedding('client A uses Stripe payments');
  assert.equal(vec.length, EMBED_DIM);
  const status = embeddingsStatus();
  assert.equal(status.dimensions, EMBED_DIM);
  assert.ok(['lightweight', 'semantic'].includes(status.mode));
});
