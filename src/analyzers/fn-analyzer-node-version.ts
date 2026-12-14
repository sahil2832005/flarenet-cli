import path from 'node:path';
import fs from 'fs-extra';
import type { CheckResult, PackageJson } from '../types/fn-type-analyzer.js';
import { failed, passed } from '../utils/fn-util-check-result.js';

/** Checks that the project declares a Node.js version. */
export async function checkNodeVersion(
    projectPath: string,
    pkg: PackageJson,
): Promise<CheckResult> {
    if (await fs.pathExists(path.join(projectPath, '.nvmrc'))) {
        return passed('Node version specified (.nvmrc)');
    }
    if (pkg.engines?.node) {
        return passed(`Node version specified (engines.node: ${pkg.engines.node})`);
    }

    return failed({
        id: 'missing-node-version',
        severity: 'warning',
        title: 'Node version not specified',
        file: 'package.json',
        current: 'No engines.node field or .nvmrc file',
        required: '"engines": { "node": ">=18.0.0" }',
        fix: 'Add to package.json: "engines": { "node": ">=18.0.0" }',
    });
}
