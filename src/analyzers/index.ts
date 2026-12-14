import path from 'node:path';
import fs from 'fs-extra';
import type { Analyzer, AnalyzerResult, PackageJson } from '../types/fn-type-analyzer.js';
import { checkAstDanger } from './fn-analyzer-ast-danger.js';
import { checkDotenv } from './fn-analyzer-dotenv.js';
import { checkEntryPoint } from './fn-analyzer-entry-point.js';
import { checkHealth } from './fn-analyzer-health.js';
import { checkLockfile } from './fn-analyzer-lockfile.js';
import { checkMalware } from './fn-analyzer-malware.js';
import { checkNodeVersion } from './fn-analyzer-node-version.js';
import { checkNodeJSOnly } from './fn-analyzer-nodejs-only.js';
import { checkPackageName } from './fn-analyzer-package-name.js';
import { checkPort } from './fn-analyzer-port.js';
import { checkSecrets } from './fn-analyzer-secrets.js';
import { checkStartScript } from './fn-analyzer-start-script.js';

// Results are shown in this order.
const ANALYZERS: Analyzer[] = [
    checkPackageName,
    checkEntryPoint,
    checkStartScript,
    checkPort,
    checkLockfile,
    checkSecrets,
    checkDotenv,
    checkHealth,
    checkNodeVersion,
    checkMalware,
    checkAstDanger,
    checkNodeJSOnly,
];

const FRAMEWORKS: Array<[dependency: string, name: string]> = [
    ['next', 'Next.js'],
    ['express', 'Express'],
    ['fastify', 'Fastify'],
    ['hono', 'Hono'],
    ['koa', 'Koa'],
];

/** Runs every check on a project and collects the results. */
export async function runAnalyzers(projectPath: string): Promise<AnalyzerResult> {
    const pkgPath = path.join(projectPath, 'package.json');
    if (!(await fs.pathExists(pkgPath))) {
        throw new Error('No package.json found. Is this a Node.js project?');
    }

    const pkg: PackageJson = await fs.readJson(pkgPath);
    const results = await Promise.all(ANALYZERS.map((check) => check(projectPath, pkg)));

    return {
        issues: results.flatMap((result) => result.issues),
        passed: results.flatMap((result) => result.passed),
        projectName: pkg.name ?? path.basename(projectPath),
        framework: detectFramework(pkg),
        entryPoint: pkg.main ?? pkg.module ?? 'index.js',
    };
}

function detectFramework(pkg: PackageJson): string {
    const dependencies = { ...pkg.dependencies, ...pkg.devDependencies };
    const match = FRAMEWORKS.find(([dependency]) => dependencies[dependency]);
    return match ? match[1] : 'Node.js';
}
