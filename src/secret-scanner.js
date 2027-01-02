/**
 * ScopeKeep — Secret and PII Scanner
 *
 * Scans text content for sensitive patterns (API keys, credentials, private keys, tokens, emails)
 * before durable memory storage to enforce GDPR and security controls.
 */

const SECRET_PATTERNS = [
  { name: 'AWS Access Key ID', regex: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, redact: '[REDACTED_AWS_KEY]' },
  { name: 'AWS Secret Key', regex: /\b[0-9a-zA-Z/+=]{40}\b(?=.*[A-Za-z])(?=.*[0-9])/g, redact: '[REDACTED_AWS_SECRET]' },
  { name: 'GitHub Personal Access Token', regex: /\bgh[pousr]_[A-Za-z0-9_]{36,255}\b/g, redact: '[REDACTED_GITHUB_TOKEN]' },
  { name: 'Generic API Key / Bearer', regex: /\b(api[_-]?key|bearer[_-]?token|secret[_-]?key)\s*[:=]\s*['"]?([a-zA-Z0-9_\-\.]{16,128})['"]?/gi, redact: '$1: "[REDACTED_SECRET]"' },
  { name: 'Private Key', regex: /-----BEGIN\s+(RSA|EC|OPENSSH|DSA|PRIVATE)\s+KEY-----[\s\S]*?-----END\s+(RSA|EC|OPENSSH|DSA|PRIVATE)\s+KEY-----/gi, redact: '[REDACTED_PRIVATE_KEY]' },
  { name: 'JWT Token', regex: /\bey[A-Za-z0-9_-]{10,}\.ey[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, redact: '[REDACTED_JWT_TOKEN]' },
  { name: 'Database URL Password', regex: /\b([a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)([^\s/@]+)(@)/gi, redact: '$1[REDACTED]$3' },
  { name: 'Private Key Header', regex: /-----BEGIN\s+(?:RSA\s+|EC\s+|OPENSSH\s+|DSA\s+)?PRIVATE\s+KEY-----[\s\S]*/gi, redact: '[REDACTED_PRIVATE_KEY]' },
  { name: 'JWT Token (short)', regex: /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g, redact: '[REDACTED_JWT_TOKEN]' },
  { name: 'OpenAI-style Key', regex: /\bsk-[A-Za-z0-9_-]{16,}\b/g, redact: '[REDACTED_API_KEY]' },
  { name: 'Bearer <redacted>', regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/g, redact: 'Bearer [REDACTED]' },
  { name: 'Slack Token', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, redact: '[REDACTED_SLACK_TOKEN]' },
  { name: 'GitHub Token (short)', regex: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g, redact: '[REDACTED_GITHUB_TOKEN]' },
  { name: 'Password Assignment', regex: /\b(password|passwd|pwd)\s*=\s*[^\s]+/gi, redact: '$1=[REDACTED]' },
  // Formats added 2027-01-02 (issue #131): common keys agents paste into
  // memory that the patterns above missed. Stripe uses underscores, so the
  // OpenAI-style `sk-` pattern never matched `sk_live_...`.
  { name: 'Stripe Secret Key', regex: /\b[sr]k_(live|test)_[A-Za-z0-9]{16,}\b/g, redact: '[REDACTED_STRIPE_KEY]' },
  { name: 'npm Token', regex: /\bnpm_[A-Za-z0-9]{30,}\b/g, redact: '[REDACTED_NPM_TOKEN]' },
  { name: 'PyPI Token', regex: /\bpypi-[A-Za-z0-9_-]{30,}\b/g, redact: '[REDACTED_PYPI_TOKEN]' },
  { name: 'Google API Key', regex: /\bAIza[A-Za-z0-9_-]{35}\b/g, redact: '[REDACTED_GOOGLE_API_KEY]' },
  { name: 'Hugging Face Token', regex: /\bhf_[A-Za-z0-9]{30,}\b/g, redact: '[REDACTED_HF_TOKEN]' },
  { name: 'Groq API Key', regex: /\bgsk_[A-Za-z0-9]{30,}\b/g, redact: '[REDACTED_GROQ_KEY]' },
  { name: 'xAI API Key', regex: /\bxai-[A-Za-z0-9]{30,}\b/g, redact: '[REDACTED_XAI_KEY]' },
  // Tokens leaked in URLs inside error messages, logs, and transcripts.
  { name: 'URL Query Token', regex: /([?&](?:token|api[_-]?key|access[_-]?token|auth|secret|password)=)[^&\s'"]+/gi, redact: '$1[REDACTED]' },
  { name: 'Authorization Basic', regex: /\bAuthorization\s*:\s*Basic\s+[A-Za-z0-9+/=]{8,}/gi, redact: 'Authorization: Basic [REDACTED]' },
  { name: 'Cookie Session', regex: /\b(session|sessionid|connect\.sid|auth_token)\s*=\s*[A-Za-z0-9._~+/=-]{16,}/gi, redact: '$1=[REDACTED]' },
  { name: 'Email Address', regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, redact: '[REDACTED_EMAIL]' }
];

/**
 * Scan text for secrets or PII.
 * @param {string} text
 * @returns {{ hasSecrets: boolean, findings: string[], sanitizedText: string }}
 */
export function scanAndSanitize(text) {
  if (!text || typeof text !== 'string') {
    return { hasSecrets: false, findings: [], sanitizedText: text || '' };
  }

  let sanitizedText = text;
  const findings = [];

  for (const pattern of SECRET_PATTERNS) {
    pattern.regex.lastIndex = 0;
    if (pattern.regex.test(text)) {
      findings.push(pattern.name);
      sanitizedText = sanitizedText.replace(pattern.regex, pattern.redact);
    }
  }

  return {
    hasSecrets: findings.length > 0,
    findings,
    sanitizedText
  };
}
