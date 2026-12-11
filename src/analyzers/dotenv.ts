import path from 'node:path';
import fs from 'fs-extra';
import { glob } from 'glob';
import type { Issue } from '../types.js';

interface CheckResult { issues: Issue[]; passed: string[]; }

// Exact pattern used by the backend validator:
// matches any line that looks like KEY=value (3+ chars) — a real env value, not a placeholder
const ENV_VALUE_PATTERN = /^[A-Z_]+=.{3,}/;

// Safe template files that the backend also skips
const SAFE_ENV_NAMES = new Set(['.env.example', '.env.sample', '.env.template']);

export async function checkDotenv(projectPath: string): Promise<CheckResult> {
  const envFiles = await glob('**/.env*', {
    cwd: projectPath,
    ignore: ['node_modules/**', 'dist/**', 'build/**'],
    absolute: true,
    dot: true,
  });

  const issues: Issue[] = [];

  for (const filePath of envFiles) {
    const name = path.basename(filePath);
    if (SAFE_ENV_NAMES.has(name)) continue;

    const content = await fs.readFile(filePath, 'utf-8');
    const lines = content.split('\n');
    const hasRealValues = lines.some(line => {
      const trimmed = line.trim();
      return !trimmed.startsWith('#') && ENV_VALUE_PATTERN.test(trimmed);
    });

    if (hasRealValues) {
      const relPath = path.relative(projectPath, filePath);
      issues.push({
        id: `committed-dotenv-${relPath}`,
        severity: 'critical',
        title: `Committed .env file with real values: ${relPath}`,
        file: relPath,
        current: `${relPath} contains real secret values and will be uploaded with your code`,
        required: `${relPath} must be in .gitignore — only .env.example (empty values) should be committed`,
        fix: `Add "${relPath}" to .gitignore, create a "${name}.example" with empty values, and remove real values from the committed file`,
      });
    }
  }

  if (issues.length === 0) {
    return { issues: [], passed: ['No committed .env files with real values'] };
  }

  return { issues, passed: [] };
}
