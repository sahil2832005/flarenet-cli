import path from 'node:path';
import fs from 'fs-extra';
import type { CheckResult } from '../types/fn-type-analyzer.js';
import { failed, passed } from '../utils/fn-util-check-result.js';

const LOCKFILES = [
    { file: 'package-lock.json', manager: 'npm' },
    { file: 'yarn.lock', manager: 'yarn' },
    { file: 'pnpm-lock.yaml', manager: 'pnpm' },
    { file: 'bun.lockb', manager: 'bun' },
];

/** Checks that the project has a lockfile. */
export async function checkLockfile(projectPath: string): Promise<CheckResult> {
    for (const { file, manager } of LOCKFILES) {
        if (await fs.pathExists(path.join(projectPath, file))) {
            return passed(`Lockfile found (${manager})`);
        }
    }

    return failed({
        id: 'missing-lockfile',
        severity: 'critical',
        title: 'No lockfile found',
        file: 'package.json',
        current: 'No package-lock.json, yarn.lock, or pnpm-lock.yaml',
        required: 'A lockfile must exist for reproducible installs',
        fix: 'Run "npm install" to generate package-lock.json',
    });
}
