import path from 'node:path';
import fs from 'fs-extra';
import type { CheckResult, PackageJson } from '../types/fn-type-analyzer.js';
import { failed, passed } from '../utils/fn-util-check-result.js';

type EntrySource = 'main' | 'scripts.start' | 'fallback';

/** Checks that the file the backend treats as the entry point exists. */
export async function checkEntryPoint(projectPath: string, pkg: PackageJson): Promise<CheckResult> {
    const { file, source } = resolveEntryPoint(pkg);

    if (await fs.pathExists(path.join(projectPath, file))) {
        return passed(`Entry point "${file}" exists`);
    }

    const field = source === 'main' ? 'main' : 'scripts.start';
    return failed({
        id: 'missing-entry-point',
        severity: 'critical',
        title: 'Entry point file not found',
        file: 'package.json',
        current: `${field} resolves to "${file}", which does not exist`,
        required: `"${file}" must exist on disk before uploading`,
        fix:
            source === 'scripts.start'
                ? `Build your project first (e.g. npm run build) so "${file}" exists, ` +
                  'or update scripts.start to point to an existing file'
                : `Create "${file}" or update the "main" field in package.json ` +
                  'to point to an existing file',
    });
}

// Must use the same order as validateStructure in the backend's validators.go.
function resolveEntryPoint(pkg: PackageJson): { file: string; source: EntrySource } {
    if (typeof pkg.main === 'string' && pkg.main.trim() !== '') {
        return { file: pkg.main.trim(), source: 'main' };
    }

    const parts = pkg.scripts?.start?.trim().split(/\s+/) ?? [];
    const nodeIndex = parts.indexOf('node');
    const file = nodeIndex === -1 ? undefined : parts[nodeIndex + 1];

    return file ? { file, source: 'scripts.start' } : { file: 'index.js', source: 'fallback' };
}
