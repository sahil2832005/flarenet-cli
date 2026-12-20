import type { Analyzer, CheckResult, ProjectFacts } from '../types/fn-type-scan.js';
import { checkBuild } from './fn-analyzer-build.js';
import { checkConnections } from './fn-analyzer-connections.js';
import { checkDotenv } from './fn-analyzer-dotenv.js';
import { checkEncryption } from './fn-analyzer-encryption.js';
import { checkHealth } from './fn-analyzer-health.js';
import { checkListen } from './fn-analyzer-listen.js';
import { checkLockfile } from './fn-analyzer-lockfile.js';
import { checkMigrations } from './fn-analyzer-migrations.js';
import { checkOutput } from './fn-analyzer-output.js';
import { checkScaling } from './fn-analyzer-scaling.js';
import { checkSecrets } from './fn-analyzer-secrets.js';
import { checkShutdown } from './fn-analyzer-shutdown.js';
import { checkStart } from './fn-analyzer-start.js';
import { checkWorker } from './fn-analyzer-worker.js';

const ANALYZERS: Analyzer[] = [
    checkLockfile,
    checkStart,
    checkListen,
    checkHealth,
    checkSecrets,
    checkDotenv,
    checkShutdown,
    checkBuild,
    checkOutput,
    checkConnections,
    checkEncryption,
    checkMigrations,
    checkWorker,
    checkScaling,
];

/** Checks a project against the rules of the FlareNet standard. */
export function runAnalyzers(facts: ProjectFacts): CheckResult {
    const results = ANALYZERS.map((check) => check(facts));
    return {
        issues: results.flatMap((result) => result.issues),
        passed: results.flatMap((result) => result.passed),
    };
}
