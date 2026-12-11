import path from 'node:path';
import { glob } from 'glob';
import type { Issue } from '../types.js';

interface CheckResult { issues: Issue[]; passed: string[]; }

// Exact map from backend validator (validators.go foreignSourceExts)
const FOREIGN_EXTENSIONS: Record<string, string> = {
  '.py':   'Python',
  '.rb':   'Ruby',
  '.php':  'PHP',
  '.go':   'Go',
  '.java': 'Java',
  '.cs':   'C#',
  '.rs':   'Rust',
  '.cpp':  'C++',
  '.c':    'C',
};

export async function checkNodeJSOnly(projectPath: string): Promise<CheckResult> {
  const files = await glob('**/*', {
    cwd: projectPath,
    ignore: ['node_modules/**', '.git/**', 'dist/**', 'build/**'],
    absolute: true,
    nodir: true,
  });

  const foreign: Array<{ file: string; lang: string }> = [];

  for (const filePath of files) {
    const ext = path.extname(filePath).toLowerCase();
    const lang = FOREIGN_EXTENSIONS[ext];
    if (lang) {
      foreign.push({ file: path.relative(projectPath, filePath), lang });
    }
  }

  if (foreign.length === 0) {
    return { issues: [], passed: ['Node.js-only project (no foreign language files)'] };
  }

  // Group by language for a cleaner message
  const byLang = new Map<string, string[]>();
  for (const { file, lang } of foreign) {
    if (!byLang.has(lang)) byLang.set(lang, []);
    byLang.get(lang)!.push(file);
  }

  const summary = [...byLang.entries()]
    .map(([lang, files]) => `${lang}: ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` (+${files.length - 3} more)` : ''}`)
    .join('; ');

  return {
    issues: [{
      id: 'non-nodejs-files',
      severity: 'critical',
      title: 'Non-Node.js source files found',
      file: foreign[0]!.file,
      current: summary,
      required: 'FlarNet only deploys Node.js projects — remove all non-JS/TS source files',
      fix: `Remove or move outside the repo: ${summary}`,
    }],
    passed: [],
  };
}
