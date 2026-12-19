import path from 'node:path';
import { execa } from 'execa';
import fs from 'fs-extra';
import { describe, expect, test } from 'vitest';
import { scanProject } from '../src/scanner/index.js';
import { leavesProject, readInProject, writeInProject } from '../src/utils/fn-util-safe-file.js';
import { takeSnapshot } from '../src/utils/fn-util-snapshot.js';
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

    test('are never read', async ({ skip }) => {
        const outside = path.join(await createProject({ 'mine.json': '{}' }), 'mine.json');
        const root = await createProject({ 'index.js': '' });
        if (!(await createLink(root, 'package.json', outside))) skip();

        expect(await readInProject(root, 'package.json')).toBeNull();
        await expect(scanProject(root)).rejects.toThrow('package.json is a link');
    });

    test('are found on the way to a file', async () => {
        const root = await createProject({ 'src/a.js': '' });
        // A junction needs no special rights on Windows.
        await fs.symlink(await createProject(), path.join(root, 'linked'), 'junction');

        expect(leavesProject(root, 'linked/a.js')).toBe(true);
        expect(leavesProject(root, 'src/a.js')).toBe(false);
    });

    test('are not followed when git still lists the files of the folder', async () => {
        const root = await createProject({ 'package.json': '{}', 'lib/a.json': '{}' });
        await execa('git', ['init', '-q'], { cwd: root });
        await execa('git', ['add', '.'], { cwd: root });
        await fs.remove(path.join(root, 'lib'));
        const outside = await createProject({ 'a.json': `{"k":"AKIA${'ABCD1234'.repeat(2)}"}` });
        await fs.symlink(outside, path.join(root, 'lib'), 'junction');

        expect(await readInProject(root, 'lib/a.json')).toBeNull();
        expect(JSON.stringify(await scanProject(root))).not.toContain('lib/a.json');
    });
});

// A crafted .git/index can list such names.
test.each(['../mine.json', 'src/../../mine.json', '..\\mine.json'])(
    'the path %s is never read',
    async (file) => {
        const parent = await createProject({ 'mine.json': '{}', 'app/src/a.js': '' });
        expect(await readInProject(path.join(parent, 'app'), file)).toBeNull();
        expect(await readInProject(path.join(parent, 'app'), 'src/a.js')).toBe('');
    },
);

test('a very large package.json is refused', async () => {
    const root = await createProject({ 'package.json': `"${'x'.repeat(600_000)}"` });
    await expect(scanProject(root)).rejects.toThrow('larger than 512 KB');
});
