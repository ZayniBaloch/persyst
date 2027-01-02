import { scanAndSanitize } from '../src/secret-scanner.js';
import assert from 'assert';

console.log('🧪 Testing ScopeKeep Secret Scanner...');

// 1. AWS Key Detection
const awsText = 'Here is my AWS key: AKIAIOSFODNN7EXAMPLE';
const awsResult = scanAndSanitize(awsText);
assert.strictEqual(awsResult.hasSecrets, true, 'Should detect AWS Key');
assert.ok(awsResult.sanitizedText.includes('[REDACTED_AWS_KEY]'), 'Should redact AWS Key');
assert.ok(!awsResult.sanitizedText.includes('AKIAIOSFODNN7EXAMPLE'), 'AWS key must not survive');

// 2. Email Detection
const emailText = 'Contact user at developer@example.com for access.';
const emailResult = scanAndSanitize(emailText);
assert.strictEqual(emailResult.hasSecrets, true, 'Should detect Email');
assert.ok(emailResult.sanitizedText.includes('[REDACTED_EMAIL]'), 'Should redact Email');

// 3. Clean Text
const cleanText = 'The database connection pool size is set to 20.';
const cleanResult = scanAndSanitize(cleanText);
assert.strictEqual(cleanResult.hasSecrets, false, 'Should pass clean text');
assert.strictEqual(cleanResult.sanitizedText, cleanText, 'Text should remain unchanged');

// 4. Issue #131 formats: each fake secret must be redacted, none may survive.
const cases = [
  ['Stripe live key ' + 'sk_' + 'live_51H7exampleFakeKey1234567890abcd in config', 'sk_' + 'live_51H7exampleFakeKey1234567890abcd', '[REDACTED_STRIPE_KEY]'],
  ['restricted ' + 'rk_' + 'test_51H7exampleFakeKey1234567890abcd', 'rk_' + 'test_51H7exampleFakeKey1234567890abcd', '[REDACTED_STRIPE_KEY]'],
  ['npm token npm_abcdefghijklmnopqrstuvwxyz0123456789ABCD', 'npm_abcdefghijklmnopqrstuvwxyz0123456789ABCD', '[REDACTED_NPM_TOKEN]'],
  ['pypi token pypi-AgEIcHlwaS5vcmcCJFakeFakeFakeFakeFake', 'pypi-AgEIcHlwaS5vcmcCJFakeFakeFakeFakeFake', '[REDACTED_PYPI_TOKEN]'],
  ['google key AIzaSyFakeFakeFakeFakeFakeFakeFake12345', 'AIzaSyFakeFakeFakeFakeFakeFakeFake12345', '[REDACTED_GOOGLE_API_KEY]'],
  ['hf token hf_abcdefghijklmnopqrstuvwxyz0123456789', 'hf_abcdefghijklmnopqrstuvwxyz0123456789', '[REDACTED_HF_TOKEN]'],
  ['groq key gsk_abcdefghijklmnopqrstuvwxyz0123456789ABCD', 'gsk_abcdefghijklmnopqrstuvwxyz0123456789ABCD', '[REDACTED_GROQ_KEY]'],
  ['xai key xai-abcdefghijklmnopqrstuvwxyz0123456789ABCD', 'xai-abcdefghijklmnopqrstuvwxyz0123456789ABCD', '[REDACTED_XAI_KEY]'],
  ['fetch failed https://api.example.com/v1?token=supersecrettoken123&x=1', 'supersecrettoken123', 'token=[REDACTED]'],
  ['Authorization: Basic dXNlcjpwYXNzd29yZA==', 'dXNlcjpwYXNzd29yZA==', 'Authorization: Basic [REDACTED]'],
  ['cookie session=abcdefghijklmnopqrstuvwxyz0123456789', 'abcdefghijklmnopqrstuvwxyz0123456789', 'session=[REDACTED]'],
];
for (const [text, secret, marker] of cases) {
  const r = scanAndSanitize(text);
  assert.strictEqual(r.hasSecrets, true, `Should detect secret in: ${text}`);
  assert.ok(r.sanitizedText.includes(marker), `Should include ${marker} for: ${text}, got ${r.sanitizedText}`);
  assert.ok(!r.sanitizedText.includes(secret), `Secret must not survive: ${text}`);
}

// 5. Clean controls that look vaguely key-like must stay untouched.
for (const text of [
  'We switched from Stripe to Paddle for payments.',
  'The session timeout is 30 minutes and token budget is 4000.',
  'See https://example.com/docs?page=2&section=auth for details.',
]) {
  const r = scanAndSanitize(text);
  assert.strictEqual(r.sanitizedText, text, `Clean text changed: ${text} -> ${r.sanitizedText}`);
}

console.log('✅ ScopeKeep Secret Scanner tests passed!');
