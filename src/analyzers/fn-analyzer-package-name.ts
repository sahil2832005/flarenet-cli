import type { CheckResult, PackageJson } from '../types/fn-type-analyzer.js';
import { failed, passed } from '../utils/fn-util-check-result.js';

/** Checks that package.json has a name. */
export async function checkPackageName(
    _projectPath: string,
    pkg: PackageJson,
): Promise<CheckResult> {
    if (typeof pkg.name === 'string' && pkg.name.trim() !== '') {
        return passed(`Package name: "${pkg.name}"`);
    }

    return failed({
        id: 'missing-package-name',
        severity: 'critical',
        title: 'Missing "name" field in package.json',
        file: 'package.json',
        current: 'No "name" field (or empty)',
        required: '"name": "your-app-name"',
        fix:
            'Add a "name" field to package.json. ' +
            'Use lowercase letters, numbers and hyphens only',
    });
}
