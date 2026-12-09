import path from 'node:path';
import fs from 'fs-extra';
import type { AnalyzerResult, Issue } from '../types.js';
import { checkStartScript } from './start-script.js';
import { checkPort } from './port.js';
import { checkLockfile } from './lockfile.js';
import { checkSecrets } from './secrets.js';
import { checkHealth } from './health.js';
import { checkNodeVersion } from './node-version.js';

export async function runAnalyzers(projectPath: string): Promise<AnalyzerResult> {
  const pkgPath = path.join(projectPath, 'package.json');

  if (!await fs.pathExists(pkgPath)) {
    throw new Error('No package.json found. Is this a Node.js project?');
  }

  const pkg = await fs.readJson(pkgPath);
  const projectName = pkg.name ?? path.basename(projectPath);

  // Detect framework
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const framework = deps['next'] ? 'Next.js'
    : deps['express'] ? 'Express'
    : deps['fastify'] ? 'Fastify'
    : deps['hono'] ? 'Hono'
    : deps['koa'] ? 'Koa'
    : 'Node.js';

  // Detect entry point
  const entryPoint = pkg.main ?? pkg.module ?? 'index.js';

  // Run all analyzers in parallel
  const [startScript, port, lockfile, secrets, health, nodeVersion] = await Promise.all([
    checkStartScript(projectPath, pkg),
    checkPort(projectPath, pkg),
    checkLockfile(projectPath),
    checkSecrets(projectPath),
    checkHealth(projectPath),
    checkNodeVersion(projectPath, pkg),
  ]);

  const allResults = [startScript, port, lockfile, secrets, health, nodeVersion];

  const issues: Issue[] = allResults.flatMap(r => r.issues);
  const passed: string[] = allResults.flatMap(r => r.passed);

  return { issues, passed, projectName, projectPath, framework, entryPoint };
}
