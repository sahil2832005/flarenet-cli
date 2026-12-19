import fs from 'fs-extra';
import path from 'node:path';
import { LOCKFILES } from '../detectors/fn-detector-runtime.js';
import type { PackageManager } from '../types/fn-type-scan.js';
import { isFileInProject, writeInProject } from './fn-util-safe-file.js';

/** The lockfiles in the project root, by package manager. */
export function findLockfiles(projectPath: string): Map<PackageManager, string[]> {
    const found = new Map<PackageManager, string[]>();
    for (const [file, manager] of Object.entries(LOCKFILES)) {
        if (!isFileInProject(projectPath, file)) continue;
        found.set(manager, [...(found.get(manager) ?? []), file]);
    }
    return found;
}

/** The manager that "packageManager" in package.json names, such as pnpm for "pnpm@10.0.0". */
export function namedManager(projectPath: string): PackageManager | null {
    const name = readPackage(projectPath)?.packageManager;
    const manager = typeof name === 'string' ? name.split('@')[0] : '';
    return Object.values(LOCKFILES).find((item) => item === manager) ?? null;
}

/**
 * Keeps the lockfiles of one manager, and removes "packageManager" when it names another,
 * so that package.json and the lockfile agree. Returns the changed files.
 */
export async function keepManager(projectPath: string, keep: PackageManager): Promise<string[]> {
    const changed: string[] = [];
    for (const [manager, files] of findLockfiles(projectPath)) {
        if (manager === keep) continue;
        for (const file of files) await fs.remove(path.join(projectPath, file));
        changed.push(...files);
    }

    const named = namedManager(projectPath);
    if (named && named !== keep) {
        const text = await fs.readFile(path.join(projectPath, 'package.json'), 'utf-8');
        const pkg = JSON.parse(text) as Record<string, unknown>;
        delete pkg.packageManager;
        await writeInProject(projectPath, 'package.json', formatLike(text, pkg));
        changed.push('package.json');
    }
    return changed;
}

function readPackage(projectPath: string): Record<string, unknown> | null {
    try {
        return fs.readJsonSync(path.join(projectPath, 'package.json')) as Record<string, unknown>;
    } catch {
        return null;
    }
}

// Keeps the indent, line endings and last newline of the file.
function formatLike(text: string, value: object): string {
    const indent = /^[ \t]+(?=")/m.exec(text)?.[0] ?? '  ';
    const newline = text.includes('\r\n') ? '\r\n' : '\n';
    const json = JSON.stringify(value, null, indent).replace(/\n/g, newline);
    return /\r?\n$/.test(text) ? json + newline : json;
}
