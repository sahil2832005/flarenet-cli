import semver from 'semver';
import type { Project } from '../types/fn-type-project.js';
import type { Detection, PackageManager, Runtime } from '../types/fn-type-scan.js';

// Versions that get security updates. The first one is the default.
const SUPPORTED_NODE = ['24', '22', '26'];

export const LOCKFILES: Record<string, PackageManager> = {
    'package-lock.json': 'npm',
    'npm-shrinkwrap.json': 'npm',
    'yarn.lock': 'yarn',
    'pnpm-lock.yaml': 'pnpm',
};

/** Finds the Node.js version and the package manager. */
export function detectRuntime(project: Project): Detection<Runtime> {
    const managers = findPackageManagers(project);
    const requested = requestedVersions(project);
    const node = requested.map(findSupported).find(Boolean) ?? SUPPORTED_NODE[0];
    const value = { node, packageManager: managers.length === 1 ? managers[0] : null };

    if (requested.length === 0 || requested.some(findSupported)) return { value, questions: [] };
    return {
        value,
        questions: [
            {
                field: 'runtime.node',
                message: `Node.js ${requested[0]} is not supported. Which version can the app use?`,
                options: SUPPORTED_NODE,
            },
        ],
    };
}

/** Lists the package managers that have a lockfile in the project root. */
export function findPackageManagers(project: Project): PackageManager[] {
    const managers = Object.entries(LOCKFILES)
        .filter(([file]) => project.files.includes(file))
        .map(([, manager]) => manager);
    return [...new Set(managers)];
}

// The most specific setting first.
function requestedVersions({ pkg, configs }: Project): string[] {
    const files = [configs.get('.nvmrc'), configs.get('.node-version')];
    return [...files, pkg.volta?.node, pkg.engines?.node]
        .map((version) => version?.trim().replace(/^v/, '') ?? '')
        .filter((version) => version && semver.validRange(version));
}

function findSupported(range: string): string | undefined {
    return SUPPORTED_NODE.find((major) => semver.intersects(`${major}.x`, range));
}
