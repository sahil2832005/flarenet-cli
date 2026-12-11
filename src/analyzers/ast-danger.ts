import path from 'node:path';
import fs from 'fs-extra';
import { glob } from 'glob';
import type { Issue } from '../types.js';

interface CheckResult { issues: Issue[]; passed: string[]; }

// Exact patterns ported from the backend validator (validators.go astDangerPatterns)
// Applied line-by-line, skipping comment lines — same as backend.
const AST_PATTERNS: Array<{ name: string; re: RegExp; fix: string }> = [
  {
    name: 'process.exit() at module level',
    re: /^process\.exit\(/,
    fix: 'Move process.exit() inside a function or event handler (e.g. process.on("SIGTERM", () => process.exit(0))). Top-level process.exit() crashes Container 2 immediately on startup.',
  },
  {
    name: '__dirname path traversal (3+ levels up)',
    re: /__dirname.*\.\.(\/\.\.){2,}/,
    fix: 'Remove deep __dirname-based path traversal. Use paths relative to the project root instead.',
  },
  {
    name: 'require() from /etc/ path',
    re: /require\s*\(\s*['"]\/etc\//,
    fix: 'Remove require() calls loading from /etc/. These are blocked by the FlarNet seccomp profile and will crash your app.',
  },
  {
    name: 'setInterval with 0ms delay',
    re: /setInterval\s*\([^,]+,\s*0\s*\)/,
    fix: 'Replace setInterval(fn, 0) with a minimum delay (e.g. setInterval(fn, 10)). A 0ms interval is a tight infinite loop that will exhaust the 512MB container memory cap.',
  },
];

export async function checkAstDanger(projectPath: string): Promise<CheckResult> {
  const files = await glob('**/*.{js,mjs,cjs,ts}', {
    cwd: projectPath,
    ignore: ['node_modules/**', '.git/**', 'dist/**', 'build/**', '**/*.test.*', '**/*.spec.*'],
    absolute: true,
  });

  const findings: Issue[] = [];

  for (const filePath of files) {
    let content: string;
    try {
      content = await fs.readFile(filePath, 'utf-8');
    } catch {
      continue;
    }

    const lines = content.split('\n');
    const relPath = path.relative(projectPath, filePath);

    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i]!.trim();
      // Skip comment lines — same as backend
      if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;

      for (const { name, re, fix } of AST_PATTERNS) {
        if (re.test(trimmed)) {
          findings.push({
            id: `ast-${relPath}-${i + 1}-${name.replace(/\s+/g, '-').toLowerCase()}`,
            severity: 'critical',
            title: `Dangerous pattern: ${name}`,
            file: relPath,
            line: i + 1,
            current: trimmed.slice(0, 100),
            required: 'Remove or rewrite this pattern',
            fix,
          });
          break;
        }
      }
    }
  }

  if (findings.length === 0) {
    return { issues: [], passed: ['No dangerous AST patterns detected'] };
  }

  return { issues: findings, passed: [] };
}
