import type { Issue } from '../types.js';

interface CheckResult { issues: Issue[]; passed: string[]; }

export async function checkPackageName(_projectPath: string, pkg: Record<string, unknown>): Promise<CheckResult> {
  const name = pkg.name;
  if (typeof name !== 'string' || name.trim() === '') {
    return {
      issues: [{
        id: 'missing-package-name',
        severity: 'critical',
        title: 'Missing "name" field in package.json',
        file: 'package.json',
        current: 'No "name" field (or empty)',
        required: '"name": "your-app-name"',
        fix: 'Add a "name" field to package.json — use lowercase letters, numbers and hyphens only',
      }],
      passed: [],
    };
  }

  return { issues: [], passed: [`Package name: "${name}"`] };
}
