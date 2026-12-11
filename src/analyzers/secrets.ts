import path from 'node:path';
import fs from 'fs-extra';
import { glob } from 'glob';
import type { Issue } from '../types.js';

interface CheckResult { issues: Issue[]; passed: string[]; }

// --- Known format patterns (high confidence, specific formats) ---
// Keep in sync with backend validator (validators.go secretPatterns)
const KNOWN_SECRET_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: 'AWS access key',     re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'GitHub token',       re: /\bgh[pousr]_[a-zA-Z0-9]{36,}\b/ },
  { name: 'Stripe live key',    re: /\bsk_live_[a-zA-Z0-9]{24,}\b/ },
  { name: 'Stripe test key',    re: /\bsk_test_[a-zA-Z0-9]{24,}\b/ },
  { name: 'Anthropic API key',  re: /\bsk-ant-[a-zA-Z0-9\-]{20,}\b/ },
  { name: 'OpenAI API key',     re: /\bsk-[a-zA-Z0-9]{32,}\b/ },
  { name: 'Private key header', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: 'Bearer token',       re: /\bBearer\s+[a-zA-Z0-9\-._~+/]{32,}\b/ },
  // Backend also checks for hardcoded JWTs (eyJ... format)
  { name: 'Hardcoded JWT',      re: /eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}/ },
];

// --- Generic variable name patterns (catches anything named like a secret) ---
// Matches: const DB_PASSWORD = "...", secret: "...", API_KEY = '...' etc.
// \b at the start prevents matching inside compound words like updatePassword or setSecretKey.
const SECRET_VAR_NAMES =
  /\b(?:password|passwd|pwd|secret|api[_-]?key|apikey|access[_-]?key|auth[_-]?token|private[_-]?key|client[_-]?secret|db[_-]?pass|database[_-]?pass|encryption[_-]?key|signing[_-]?key|jwt[_-]?secret|webhook[_-]?secret)\b/i;

// Value must be a non-empty quoted string of at least 8 chars that is NOT a placeholder
const QUOTED_VALUE_RE = /[=:]\s*['"`]([^'"`\s]{8,})['"`]/;

// Placeholders we should ignore (not real secrets)
const PLACEHOLDER_VALUES = /^(your[_-]|xxx|placeholder|example|changeme|todo|fixme|replace|insert|<|{|\$\{)/i;

// Lines that are already using env vars — skip
const ALREADY_ENV = /process\.env\./;

const IGNORE_PATTERNS = [
  'node_modules/**',
  'dist/**',
  'build/**',
  '.next/**',
  '**/*.test.*',
  '**/*.spec.*',
  '**/*.md',
  '.env.example',
  '.env.sample',
  '.env.template',
];

export async function checkSecrets(projectPath: string): Promise<CheckResult> {
  const files = await glob('**/*.{js,ts,mjs,cjs,json,yaml,yml}', {
    cwd: projectPath,
    ignore: IGNORE_PATTERNS,
    absolute: true,
  });

  const findings: Issue[] = [];

  for (const file of files) {
    // Skip .env files themselves — they're the right place for secrets
    if (path.basename(file) === '.env') continue;

    const content = await fs.readFile(file, 'utf-8');
    const lines = content.split('\n');

    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      // Skip comments
      if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('*')) return;
      // Skip lines already using process.env
      if (ALREADY_ENV.test(line)) return;

      const relPath = path.relative(projectPath, file);
      const lineNo = idx + 1;

      // Check known format patterns first
      for (const { name, re } of KNOWN_SECRET_PATTERNS) {
        if (re.test(line)) {
          findings.push(makeFinding(name, relPath, lineNo, trimmed));
          return;
        }
      }

      // Check generic variable name patterns
      if (SECRET_VAR_NAMES.test(line)) {
        const valueMatch = QUOTED_VALUE_RE.exec(line);
        if (valueMatch) {
          const value = valueMatch[1]!;
          if (!PLACEHOLDER_VALUES.test(value)) {
            findings.push(makeFinding('Hardcoded secret value', relPath, lineNo, trimmed));
          }
        }
      }
    });
  }

  if (findings.length === 0) {
    return { issues: [], passed: ['No hardcoded secrets detected'] };
  }

  return { issues: findings, passed: [] };
}

function makeFinding(name: string, file: string, line: number, currentLine: string): Issue {
  return {
    id: `secret-${file}-${line}`,
    severity: 'critical',
    title: `Hardcoded secret: ${name}`,
    file,
    line,
    current: currentLine.slice(0, 80) + (currentLine.length > 80 ? '…' : ''),
    required: 'Use process.env.YOUR_SECRET_NAME instead',
    fix: 'Move value to .env file, add .env to .gitignore, reference via process.env',
  };
}
