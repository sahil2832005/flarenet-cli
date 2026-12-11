import path from 'node:path';
import fs from 'fs-extra';
import type { Issue } from '../types.js';

interface CheckResult { issues: Issue[]; passed: string[]; }

export async function checkEntryPoint(projectPath: string, pkg: Record<string, unknown>): Promise<CheckResult> {
  // Determine what the backend validator will resolve as the entry point.
  // Backend logic: main > parse node <file> from scripts.start > fallback index.js
  let entrypoint = 'index.js';
  let source = 'fallback';

  if (typeof pkg.main === 'string' && pkg.main.trim() !== '') {
    entrypoint = pkg.main.trim();
    source = 'main';
  } else {
    const scripts = pkg.scripts as Record<string, string> | undefined;
    if (typeof scripts?.start === 'string' && scripts.start.trim() !== '') {
      const parts = scripts.start.trim().split(/\s+/);
      const nodeIdx = parts.indexOf('node');
      if (nodeIdx !== -1 && nodeIdx + 1 < parts.length) {
        entrypoint = parts[nodeIdx + 1]!;
        source = 'scripts.start';
      }
    }
  }

  const entryPath = path.join(projectPath, entrypoint);
  if (!await fs.pathExists(entryPath)) {
    return {
      issues: [{
        id: 'missing-entry-point',
        severity: 'critical',
        title: 'Entry point file not found',
        file: 'package.json',
        current: `${source === 'main' ? 'main' : 'scripts.start'} resolves to "${entrypoint}" — file does not exist`,
        required: `"${entrypoint}" must exist on disk before uploading`,
        fix: source === 'scripts.start'
          ? `Build your project first (e.g. npm run build) so "${entrypoint}" exists, or update scripts.start to point to an existing file`
          : `Create "${entrypoint}" or update the "main" field in package.json to point to an existing file`,
      }],
      passed: [],
    };
  }

  return { issues: [], passed: [`Entry point "${entrypoint}" exists`] };
}
