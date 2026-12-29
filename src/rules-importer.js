/**
 * rules-importer.js — Import existing project rules from CLAUDE.md, AGENTS.md,
 * .cursorrules, .cursor/rules/*.mdc, and .github/copilot-instructions.md (#91).
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { basename, join, relative, resolve } from 'path';
import { resolveCodeAnchors } from './anchors.js';

const SCOPEKEEP_HEADER = '# ScopeKeep Memory Integration';
const STRUCTURED_PREFIX_RE = /^(?:Decision|Rule|Preference|Architecture|Constraint|Invariant|Config|Stack|API|Schema)\s*:/i;
const BOILERPLATE_HEADINGS = new Set([
  'table of contents',
  'contents',
  'overview',
  'introduction',
  'getting started',
  'installation',
  'license',
  'contributing',
  'active context',
  'active context (critical)',
  'proactive memory retrieval',
  'proactive memory storage',
  'proactive memory storage (critical)',
  'explicit user save requests',
  'mandatory completion checklist',
  'mandatory completion checklist (hard constraint)'
]);

const KNOWN_RULE_FILES = [
  'CLAUDE.md',
  'AGENTS.md',
  '.cursorrules',
  '.github/copilot-instructions.md'
];

export function stripScopeKeepBoilerplate(markdown) {
  let text = String(markdown || '').replace(/\r\n/g, '\n');

  // Strip YAML frontmatter (common in .cursor/rules/*.mdc)
  text = text.replace(/^---\n[\s\S]*?\n---\n?/, '');

  // Strip embedded ScopeKeep Active Context blocks
  text = text.replace(/<!--\s*PERSYST_CONTEXT_START\s*-->[\s\S]*?<!--\s*PERSYST_CONTEXT_END\s*-->/g, '');

  // Strip ScopeKeep Memory Integration section up to next top-level heading or EOF
  const lines = text.split('\n');
  const kept = [];
  let skippingScopeKeep = false;
  for (const line of lines) {
    if (line.trim() === SCOPEKEEP_HEADER) {
      skippingScopeKeep = true;
      continue;
    }
    if (skippingScopeKeep && /^#\s+/.test(line)) {
      skippingScopeKeep = false;
    }
    if (!skippingScopeKeep) kept.push(line);
  }
  return kept.join('\n');
}

export function discoverRuleFiles(projectRoot, targetPath = null) {
  const root = resolve(projectRoot || process.cwd());
  if (targetPath) {
    const absTarget = resolve(root, targetPath);
    if (!existsSync(absTarget)) {
      throw new Error(`Rule source path does not exist: ${targetPath}`);
    }
    if (statSync(absTarget).isFile()) {
      return [absTarget];
    }
    return discoverRuleFilesInDir(absTarget);
  }
  return discoverRuleFilesInDir(root);
}

function discoverRuleFilesInDir(dir) {
  const found = [];
  for (const rel of KNOWN_RULE_FILES) {
    const full = join(dir, rel);
    if (existsSync(full) && statSync(full).isFile()) {
      const cleaned = stripScopeKeepBoilerplate(readFileSync(full, 'utf8')).trim();
      if (cleaned.length > 0) found.push(full);
    }
  }

  const cursorRulesDir = join(dir, '.cursor', 'rules');
  if (existsSync(cursorRulesDir) && statSync(cursorRulesDir).isDirectory()) {
    const entries = readdirSync(cursorRulesDir)
      .filter(name => /\.(?:mdc|md)$/i.test(name) && name.toLowerCase() !== 'scopekeep.mdc')
      .sort();
    for (const entry of entries) {
      const full = join(cursorRulesDir, entry);
      if (statSync(full).isFile()) {
        const cleaned = stripScopeKeepBoilerplate(readFileSync(full, 'utf8')).trim();
        if (cleaned.length > 0) found.push(full);
      }
    }
  }

  const agentsSub = join(dir, '.agents', 'AGENTS.md');
  if (existsSync(agentsSub) && statSync(agentsSub).isFile()) {
    const cleaned = stripScopeKeepBoilerplate(readFileSync(agentsSub, 'utf8')).trim();
    if (cleaned.length > 0) found.push(agentsSub);
  }

  return found;
}

function cleanRuleLine(raw) {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .replace(/^\*\*([^*]+)\*\*:\s*/, '$1: ')
    .trim();
}

function isBoilerplateLine(text) {
  if (!text || text.length < 15) return true;
  if (/^[-*_]{3,}$/.test(text)) return true;
  if (/^!\[.*\]\(.*\)$/.test(text)) return true;
  if (/^https?:\/\/\S+$/i.test(text)) return true;
  if (/^\|[\s-:|]+\|$/.test(text)) return true;
  if (/^scopekeep\b.*memory integration/i.test(text)) return true;
  return false;
}

function formatAtomicRule(rawText, heading) {
  const cleaned = cleanRuleLine(rawText);
  if (isBoilerplateLine(cleaned)) return null;

  if (STRUCTURED_PREFIX_RE.test(cleaned)) {
    return cleaned;
  }

  const cleanHeading = heading ? heading.replace(/[*_`]/g, '').trim() : '';
  if (
    cleanHeading &&
    !BOILERPLATE_HEADINGS.has(cleanHeading.toLowerCase()) &&
    cleanHeading.length <= 48 &&
    !cleaned.toLowerCase().includes(cleanHeading.toLowerCase())
  ) {
    return `Rule: [${cleanHeading}] ${cleaned}`;
  }
  return `Rule: ${cleaned}`;
}

export function normalizeRuleForDedup(text) {
  return String(text || '')
    .replace(/^\s*Rule\s*:\s*/i, '')
    .replace(/^\s*\[[^\]]{1,64}\]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function parseRulesMarkdown(markdown, { sourceLabel = '' } = {}) {
  const cleaned = stripScopeKeepBoilerplate(markdown);
  const lines = cleaned.split('\n');
  const rules = [];
  const seen = new Set();

  let currentHeading = '';
  let skipBoilerplateSectionLevel = null;
  let inCodeBlock = false;
  let paragraphBuf = [];

  const pushRule = (text) => {
    if (skipBoilerplateSectionLevel !== null) return;
    const rawCleaned = cleanRuleLine(text);
    const formatted = formatAtomicRule(rawCleaned, currentHeading);
    if (!formatted) return;
    const key = formatted.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    rules.push({
      content: formatted,
      rawText: rawCleaned,
      heading: currentHeading || null,
      source: sourceLabel || null
    });
  };

  const flushParagraph = () => {
    if (paragraphBuf.length === 0) return;
    const joined = paragraphBuf.join(' ').trim();
    paragraphBuf = [];
    if (skipBoilerplateSectionLevel !== null) return;
    if (joined.length >= 20) {
      pushRule(joined);
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (/^```/.test(trimmed)) {
      flushParagraph();
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    if (!trimmed) {
      flushParagraph();
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      const level = headingMatch[1].length;
      const title = headingMatch[2].replace(/\s*#+\s*$/, '').trim();
      if (BOILERPLATE_HEADINGS.has(title.toLowerCase())) {
        skipBoilerplateSectionLevel = level;
        currentHeading = '';
      } else if (skipBoilerplateSectionLevel !== null && level > skipBoilerplateSectionLevel) {
        // Nested subsection inside a boilerplate section stays skipped (#109)
      } else {
        skipBoilerplateSectionLevel = null;
        currentHeading = title;
      }
      continue;
    }

    if (skipBoilerplateSectionLevel !== null) continue;

    if (/^[-*_]{3,}$/.test(trimmed) || /^<!--[\s\S]*-->$/.test(trimmed)) {
      flushParagraph();
      continue;
    }

    const bulletMatch = trimmed.match(/^(?:[-*+]|\d+\.)\s+(.+)$/);
    if (bulletMatch) {
      flushParagraph();
      pushRule(bulletMatch[1]);
      continue;
    }

    // Skip markdown table rows
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      flushParagraph();
      continue;
    }

    paragraphBuf.push(trimmed.replace(/^>\s*/, ''));
  }

  flushParagraph();
  return rules;
}

export function extractRulesFromWorkspace(projectRoot, targetPath = null) {
  const root = resolve(projectRoot || process.cwd());
  const files = discoverRuleFiles(root, targetPath);
  const allRules = [];
  const seen = new Set();

  for (const filePath of files) {
    const relLabel = relative(root, filePath).replace(/\\/g, '/') || basename(filePath);
    const content = readFileSync(filePath, 'utf8');
    const parsed = parseRulesMarkdown(content, { sourceLabel: relLabel });
    for (const rule of parsed) {
      const key = rule.content.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const anchorResult = resolveCodeAnchors({
        content: rule.content,
        projectRoot: root,
        scope: 'project'
      });
      allRules.push({
        ...rule,
        anchors: anchorResult.anchors,
        anchorsJson: anchorResult.json
      });
    }
  }

  return { files, rules: allRules };
}
