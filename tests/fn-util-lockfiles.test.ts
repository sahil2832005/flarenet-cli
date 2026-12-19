import path from 'node:path';
import fs from 'fs-extra';
import { describe, expect, test } from 'vitest';
import { findLockfiles, keepManager, namedManager } from '../src/utils/fn-util-lockfiles.js';
import { createProject } from './fn-util-project.js';

const PACKAGE = '{\n    "name": "api",\n    "packageManager": "pnpm@10.20.0"\n}\n';

async function projectWithTwoLockfiles() {
    return createProject({
        'package.json': PACKAGE,
        'package-lock.json': '{}',
        'pnpm-lock.yaml': '',
    });
}

describe('lockfiles', () => {
    test('finds the lockfiles and the manager that package.json names', async () => {
        const root = await projectWithTwoLockfiles();

        expect([...findLockfiles(root).keys()]).toEqual(['npm', 'pnpm']);
        expect(namedManager(root)).toBe('pnpm');
    });

    test('keeps the named manager and leaves package.json as it is', async () => {
        const root = await projectWithTwoLockfiles();

        expect(await keepManager(root, 'pnpm')).toEqual(['package-lock.json']);
        expect(await fs.readFile(path.join(root, 'package.json'), 'utf-8')).toBe(PACKAGE);
    });

    test('removes packageManager when another manager is kept, in the same format', async () => {
        const root = await projectWithTwoLockfiles();

        expect(await keepManager(root, 'npm')).toEqual(['pnpm-lock.yaml', 'package.json']);
        expect(await fs.readFile(path.join(root, 'package.json'), 'utf-8')).toBe(
            '{\n    "name": "api"\n}\n',
        );
        expect(await fs.pathExists(path.join(root, 'package-lock.json'))).toBe(true);
    });
});
