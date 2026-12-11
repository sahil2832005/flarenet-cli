import path from 'node:path';
import fs from 'fs-extra';
import type { AnalyzerResult, Issue } from '../types.js';
import { checkStartScript } from './start-script.js';
import { checkPort } from './port.js';
import { checkLockfile } from './lockfile.js';
import { checkSecrets } from './secrets.js';
import { checkHealth } from './health.js';
import { checkNodeVersion } from './node-version.js';
import { checkEntryPoint } from './entry-point.js';
import { checkPackageName } from './package-name.js';
import { checkDotenv } from './dotenv.js';
import { checkMalware } from './malware.js';
import { checkAstDanger } from './ast-danger.js';
import { checkNodeJSOnly } from './nodejs-only.js';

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

  // Run all 12 analyzers in parallel.
  // The first 6 mirror the backend's 6 validators exactly.
  // The remaining 6 are pre-flight checks that catch issues before upload.
  const [
    packageName, entryPointCheck, startScript,
    port, lockfile, secrets, dotenv,
    health, nodeVersion,
    malware, astDanger, nodejsOnly,
  ] = await Promise.all([
    checkPackageName(projectPath, pkg),       // mirrors backend: packageJson.name
    checkEntryPoint(projectPath, pkg),        // mirrors backend: structure (entry file exists)
    checkStartScript(projectPath, pkg),       // mirrors backend: packageJson.start + blocks dev tools
    checkPort(projectPath, pkg),              // pre-flight: catches hardcoded ports before backend
    checkLockfile(projectPath),               // pre-flight: lockfile required for npm install
    checkSecrets(projectPath),                // mirrors backend: secrets (+ JWT added)
    checkDotenv(projectPath),                 // mirrors backend: secrets (.env with real values)
    checkHealth(projectPath),                 // pre-flight: load balancer health check
    checkNodeVersion(projectPath, pkg),       // pre-flight: engine version
    checkMalware(projectPath),                // mirrors backend: malware (exact same patterns)
    checkAstDanger(projectPath),              // mirrors backend: ast (exact same patterns)
    checkNodeJSOnly(projectPath),             // mirrors backend: nodejsOnly (exact same extensions)
  ]);

  const allResults = [
    packageName, entryPointCheck, startScript,
    port, lockfile, secrets, dotenv,
    health, nodeVersion,
    malware, astDanger, nodejsOnly,
  ];

  const issues: Issue[] = allResults.flatMap(r => r.issues);
  const passed: string[] = allResults.flatMap(r => r.passed);

  return { issues, passed, projectName, projectPath, framework, entryPoint };
}
