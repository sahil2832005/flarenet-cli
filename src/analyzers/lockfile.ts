import path from 'node:path';
import fs from 'fs-extra';
import type { Issue } from '../types.js';

interface CheckResult { issues: Issue[]; passed: string[]; }

export async function checkLockfile(projectPath: string): Promise<CheckResult> {
  const lockfiles = [
    { file: 'package-lock.json', manager: 'npm' },
    { file: 'yarn.lock',         manager: 'yarn' },
    { file: 'pnpm-lock.yaml',    manager: 'pnpm' },
    { file: 'bun.lockb',         manager: 'bun' },
  ];

  for (const { file, manager } of lockfiles) {
    if (await fs.pathExists(path.join(projectPath, file))) {
      return { issues: [], passed: [`Lockfile found (${manager})`] };
    }
  }

  return {
    issues: [{
      id: 'missing-lockfile',
      severity: 'critical',
      title: 'No lockfile found',
      file: 'package.json',
      current: 'No package-lock.json, yarn.lock, or pnpm-lock.yaml',
      required: 'A lockfile must exist for reproducible installs',
      fix: 'Run "npm install" to generate package-lock.json',
    }],
    passed: [],
  };
}
