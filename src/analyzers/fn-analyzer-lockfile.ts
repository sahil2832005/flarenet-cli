import { findPackageManagers, LOCKFILES } from '../detectors/fn-detector-runtime.js';
import type { CheckResult, ProjectFacts } from '../types/fn-type-scan.js';
import { checkResult } from '../utils/fn-util-check-result.js';

/** Rule 1: the project has exactly one lockfile. */
export function checkLockfile({ project }: ProjectFacts): CheckResult {
    const managers = findPackageManagers(project);
    if (managers.length === 1) return checkResult([], `Lockfile found (${managers[0]})`);

    const lockfiles = Object.keys(LOCKFILES).filter((file) => project.files.includes(file));
    const isMissing = lockfiles.length === 0;
    return checkResult(
        [
            {
                id: isMissing ? 'missing-lockfile' : 'several-lockfiles',
                rule: 1,
                severity: 'critical',
                title: isMissing ? 'No lockfile' : 'More than one lockfile',
                file: 'package.json',
                current: isMissing ? 'No npm, yarn or pnpm lockfile' : lockfiles.join(', '),
                required: 'Exactly one lockfile in the project root',
                fix: isMissing
                    ? 'Run "npm install" and commit package-lock.json. Remove it from .gitignore.'
                    : 'Keep the lockfile of the package manager you use. Delete the others.',
            },
        ],
        '',
    );
}
