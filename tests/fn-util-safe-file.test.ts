import path from 'node:path';
import fs from 'fs-extra';
import { describe, expect, test } from 'vitest';
import { takeSnapshot } from '../src/utils/fn-util-snapshot.js';
import { writeInProject } from '../src/utils/fn-util-write.js';
import { createProject } from './fn-util-project.js';

// Windows allows links only in developer mode or as an administrator.
async function createLink(root: string, name: string, target: string): Promise<boolean> {
    return fs.symlink(target, path.join(root, name), 'file').then(
        () => true,
        () => false,
    );
}

describe('links that lead out of the project', () => {
    test('are never written to or copied', async ({ skip }) => {
        const outside = path.join(await createProject({ 'mine.json': 'mine' }), 'mine.json');
        const root = await createProject({ 'index.js': '' });
        if (!(await createLink(root, 'flarenet.json', outside))) skip();

        const write = writeInProject(root, 'flarenet.json', 'new');
        await expect(write).rejects.toThrow('flarenet.json is a link');
        expect(await fs.readFile(outside, 'utf-8')).toBe('mine');
        expect([...(await takeSnapshot(root)).files.keys()]).toEqual(['index.js']);
    });
});
