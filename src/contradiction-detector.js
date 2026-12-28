/**
 * contradiction-detector.js — Deterministic Two-Stage Rule-Based Supersession Detector (M3)
 *
 * Stage 1: Candidate filtering by cosine similarity > 0.70 (top-20 neighbours).
 * Stage 2: Deterministic lexical/structural rules (no LLM calls on the write path):
 *   - Guard: Elaborations / subsets without negation or value replacement are compatible.
 *   - Rule A: Polarity / negation flip on matching subject terms.
 *   - Rule B: Curated technical antonym pairs.
 *   - Rule C: Explicit supersession / migration phrases or slot value/version replacement.
 */

const STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'as', 'into',
  'that', 'this', 'it', 'we', 'our', 'project', 'repo', 'repository', 'codebase',
  'app', 'application', 'system',
  'should', 'shall', 'will', 'can', 'may', 'and', 'or', 'if', 'when', 'than'
]);

const NEGATION_TOKENS = new Set([
  'not', 'never', 'no', 'none', 'without', 'disable', 'disabled', 'off',
  'false', 'disallow', 'forbid', 'forbidden', 'avoid', 'drop', 'dropped',
  'remove', 'removed', 'deprecate', 'deprecated'
]);

const AFFIRMATIVE_TOKENS = new Set([
  'enable', 'enabled', 'on', 'true', 'allow', 'allowed', 'use', 'using',
  'uses', 'require', 'required', 'must', 'always', 'keep', 'active'
]);

const ANTONYM_PAIRS = [
  ['enable', 'disable'],
  ['enabled', 'disabled'],
  ['allow', 'deny'],
  ['allowed', 'forbidden'],
  ['true', 'false'],
  ['on', 'off'],
  ['sync', 'async'],
  ['synchronous', 'asynchronous'],
  ['stateful', 'stateless'],
  ['mutable', 'immutable'],
  ['public', 'private'],
  ['local', 'cloud'],
  ['online', 'offline'],
  ['monolith', 'microservices'],
  ['sql', 'nosql'],
  ['rest', 'graphql'],
  ['light', 'dark'],
  ['include', 'exclude'],
  ['encrypted', 'plaintext']
];

const SUPERSESSION_PHRASES = [
  /\bmigrat(?:e|ed|ing)\s+(?:from\s+\S+\s+)?to\b/i,
  /\bswitch(?:ed|ing)?\s+(?:from\s+\S+\s+)?to\b/i,
  /\breplac(?:e|ed|ing)\b/i,
  /\bdeprecat(?:e|ed|ing)\b/i,
  /\bin\s+favor\s+of\b/i,
  /\binstead\s+of\b/i,
  /\bupgrad(?:e|ed|ing)\s+to\b/i,
  /\bchang(?:e|ed|ing)\s+.*\bto\b/i
];

const EXCLUSIVE_FAMILIES = [
  ['react', 'vue', 'angular', 'svelte', 'solid'],
  ['sqlite', 'postgresql', 'postgres', 'mysql', 'mongodb', 'mariadb', 'dynamodb'],
  ['npm', 'pnpm', 'yarn', 'bun'],
  ['jest', 'vitest', 'mocha', 'ava', 'pytest', 'unittest'],
  ['express', 'fastify', 'koa', 'hono', 'nestjs'],
  ['tailwind', 'tailwindcss', 'bootstrap', 'sass', 'styled-components'],
  ['jwt', 'session', 'oauth', 'passkey'],
  ['tabs', 'spaces'],
  ['snake_case', 'camelcase', 'pascalcase', 'kebab-case'],
  ['prettier', 'biome', 'dprint'],
  ['pip', 'poetry', 'uv', 'conda'],
  ['axios', 'fetch', 'got']
];

function stripCategoryPrefix(text) {
  return String(text || '').replace(/^\s*(?:preference|decision|rule|config|stack|note|convention|policy)\s*:\s*/i, '');
}

function tokenize(text) {
  return stripCategoryPrefix(text)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function contentTokens(tokens) {
  return tokens.filter(t => !STOPWORDS.has(t) && !NEGATION_TOKENS.has(t) && !AFFIRMATIVE_TOKENS.has(t));
}

function extractNumericOrVersionTokens(tokens) {
  return tokens.filter(t => /^\d+(?:\.\d+)*[a-z]*$/i.test(t) || /^v\d+(?:\.\d+)*$/i.test(t));
}

/**
 * Evaluate whether `newText` contradicts / supersedes `oldText` (assuming Stage 1 similarity > 0.70).
 * @param {string} oldText
 * @param {string} newText
 * @param {number} similarity - Cosine similarity in [0, 1]
 * @returns {{ contradicts: boolean, rule: string|null, reason: string|null }}
 */
export function evaluateContradictionPair(oldText, newText, similarity = 1.0, minSimilarity = 0.50) {
  if (similarity <= minSimilarity) {
    return { contradicts: false, rule: null, reason: null };
  }

  const oldTokens = tokenize(oldText);
  const newTokens = tokenize(newText);
  if (oldTokens.length === 0 || newTokens.length === 0) {
    return { contradicts: false, rule: null, reason: null };
  }

  const oldContent = new Set(contentTokens(oldTokens));
  const newContent = new Set(contentTokens(newTokens));

  let sharedCount = 0;
  for (const tok of oldContent) {
    if (newContent.has(tok)) sharedCount++;
  }
  const minSize = Math.min(oldContent.size, newContent.size) || 1;
  const subsetRatio = sharedCount / minSize;

  const oldHasNeg = oldTokens.some(t => NEGATION_TOKENS.has(t));
  const newHasNeg = newTokens.some(t => NEGATION_TOKENS.has(t));

  // Rule A: Polarity flip on same subject
  if (oldHasNeg !== newHasNeg && subsetRatio >= 0.35) {
    return {
      contradicts: true,
      rule: 'polarity_flip',
      reason: 'Polarity/negation flip detected on matching subject terms'
    };
  }

  // Rule B: Explicit antonym pair on same subject
  const oldSet = new Set(oldTokens);
  const newSet = new Set(newTokens);
  if (subsetRatio >= 0.30) {
    for (const [a, b] of ANTONYM_PAIRS) {
      if ((oldSet.has(a) && newSet.has(b)) || (oldSet.has(b) && newSet.has(a))) {
        return {
          contradicts: true,
          rule: 'antonym_pair',
          reason: `Antonym substitution detected (${a} <-> ${b})`
        };
      }
    }
  }

  // Rule C1: Mutually exclusive technology/slot family substitution
  // Exclude the swapped slot term itself from the denominator so short rules
  // like "Use spaces for indentation in Beta" vs "Use tabs for indentation" match cleanly.
  const slotSubjectRatio = sharedCount / Math.max(1, minSize - 1);
  if (sharedCount >= 1 && (subsetRatio >= 0.30 || slotSubjectRatio >= 0.30)) {
    for (const family of EXCLUSIVE_FAMILIES) {
      const oldMatches = family.filter(item => oldSet.has(item));
      const newMatches = family.filter(item => newSet.has(item));
      if (
        oldMatches.length > 0 &&
        newMatches.length > 0 &&
        oldMatches.join(',') !== newMatches.join(',')
      ) {
        return {
          contradicts: true,
          rule: 'key_term_substitution',
          reason: `Key-term substitution (${oldMatches.join('/')} -> ${newMatches.join('/')})`
        };
      }
    }
  }

  // Rule C2: Numeric / port / version replacement on matching subject
  const oldNums = extractNumericOrVersionTokens(oldTokens);
  const newNums = extractNumericOrVersionTokens(newTokens);
  if (
    subsetRatio >= 0.40 &&
    oldNums.length > 0 &&
    newNums.length > 0 &&
    oldNums.join(',') !== newNums.join(',')
  ) {
    return {
      contradicts: true,
      rule: 'value_substitution',
      reason: `Numeric/version value changed (${oldNums.join(',')} -> ${newNums.join(',')})`
    };
  }

  // Rule C3: Explicit supersession / migration phrasing with shared topic
  if (subsetRatio >= 0.30 && SUPERSESSION_PHRASES.some(rx => rx.test(newText))) {
    return {
      contradicts: true,
      rule: 'explicit_supersession',
      reason: 'Explicit migration/replacement phrasing on matching topic'
    };
  }

  // Guard: Elaboration / subset (all or nearly all old content tokens preserved, no conflict signal)
  if (subsetRatio >= 0.80) {
    return { contradicts: false, rule: 'elaboration_compatible', reason: null };
  }

  return { contradicts: false, rule: null, reason: null };
}
