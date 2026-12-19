import type { ScanResult } from '../types/fn-type-scan.js';
import { isSecretFile, type Snapshot } from './fn-util-snapshot.js';

const CI_FILE = /^\.github\//;

/** Files that still set the variables from before a fix. Holds names only, never values. */
export interface EnvUpdate {
    files: string[];
    /** Variables that the code reads now, and that have no default. */
    added: string[];
    /** Variables that the code no longer reads. */
    removed: string[];
}

/** Finds the .env and CI files that the user must update, because the CLI never changes them. */
export function findEnvUpdate(
    { files }: Snapshot,
    before: ScanResult,
    after: ScanResult,
): EnvUpdate | null {
    const removed = before.variables.filter((name) => !after.variables.includes(name));
    const { needs, env } = after.config;
    const required = [
        ...Object.values(needs).map((need) => need.env),
        ...Object.keys(env).filter((name) => !env[name].optional),
    ];
    const added = required.filter(
        (name) => after.variables.includes(name) && !before.variables.includes(name),
    );

    const outdated = [...files].flatMap(([file, { content }]) => {
        if (!isSecretFile(file) && !CI_FILE.test(file)) return [];
        const text = content?.toString('utf-8') ?? '';
        const isMissing = file === '.env' && added.some((name) => !hasName(text, name));
        return isMissing || removed.some((name) => hasName(text, name)) ? [file] : [];
    });
    return outdated.length > 0 ? { files: outdated.sort(), added, removed } : null;
}

function hasName(text: string, name: string): boolean {
    return new RegExp(`\\b${name}\\b`).test(text);
}
