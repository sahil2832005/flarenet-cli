import path from 'node:path';
import fs from 'fs-extra';
import type { Issue } from '../types.js';

interface CheckResult { issues: Issue[]; passed: string[]; }

export async function checkNodeVersion(projectPath: string, pkg: Record<string, unknown>): Promise<CheckResult> {
  // Check .nvmrc
  const nvmrcPath = path.join(projectPath, '.nvmrc');
  if (await fs.pathExists(nvmrcPath)) {
    return { issues: [], passed: ['Node version specified (.nvmrc)'] };
  }

  // Check engines field in package.json
  const engines = pkg.engines as Record<string, string> | undefined;
  if (engines?.node) {
    return { issues: [], passed: [`Node version specified (engines.node: ${engines.node})`] };
  }

  return {
    issues: [{
      id: 'missing-node-version',
      severity: 'warning',
      title: 'Node version not specified',
      file: 'package.json',
      current: 'No engines.node field or .nvmrc file',
      required: '"engines": { "node": ">=18.0.0" }',
      fix: 'Add to package.json: "engines": { "node": ">=18.0.0" }',
    }],
    passed: [],
  };
}
