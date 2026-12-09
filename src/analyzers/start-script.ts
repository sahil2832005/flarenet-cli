import type { Issue } from '../types.js';

interface CheckResult { issues: Issue[]; passed: string[]; }

export async function checkStartScript(projectPath: string, pkg: Record<string, unknown>): Promise<CheckResult> {
  const scripts = pkg.scripts as Record<string, string> | undefined;

  if (!scripts?.start) {
    // Try to detect the entry point to suggest a fix
    const main = (pkg.main as string) ?? 'index.js';
    return {
      issues: [{
        id: 'missing-start-script',
        severity: 'critical',
        title: 'Missing start script',
        file: 'package.json',
        current: 'No "start" script in scripts field',
        required: `"start": "node ${main}"`,
        fix: `Add to package.json scripts: "start": "node ${main}"`,
      }],
      passed: [],
    };
  }

  return {
    issues: [],
    passed: ['Start script present'],
  };
}
