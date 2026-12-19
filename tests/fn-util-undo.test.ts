import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';
import { describe, expect, test, vi } from 'vitest';
import { undoCommand } from '../src/commands/fn-command-undo.js';
import { takeSnapshot } from '../src/utils/fn-util-snapshot.js';
import {
    applyUndo,
    findEditedSince,
    readUndo,
    saveUndo,
    startUndo,
} from '../src/utils/fn-util-undo.js';
import { createProject } from './fn-util-project.js';

// A project and a home folder, with one run that changed, created and deleted a file.
async function projectAfterRun({ killed = false } = {}) {
    const home = await createProject();
    const root = await createProject({ 'index.js': 'before\n', 'yarn.lock': 'lock\n' });
    const snapshot = await takeSnapshot(root);
    await startUndo(snapshot, home);
    await fs.writeFile(path.join(root, 'index.js'), 'after\n');
    await fs.remove(path.join(root, 'yarn.lock'));
    await fs.outputFile(path.join(root, 'src/health.js'), 'health\n');
    if (!killed) await saveUndo(snapshot, home);
    return { home, root };
}

async function read(root: string, file: string): Promise<string | null> {
    const fullPath = path.join(root, file);
    return (await fs.pathExists(fullPath)) ? fs.readFile(fullPath, 'utf-8') : null;
}

describe('undo', () => {
    test.each([
        ['a finished run', false],
        ['a run that was killed', true],
    ])('puts every file back as it was before %s', async (_label, killed) => {
        const { home, root } = await projectAfterRun({ killed });
        const record = await readUndo(root, home);

        expect(record?.interrupted).toBe(killed);
        expect(record?.files.map(({ file, kind }) => [file, kind])).toEqual([
            ['index.js', 'changed'],
            ['src/health.js', 'created'],
            ['yarn.lock', 'deleted'],
        ]);
        expect(await applyUndo(record!, home)).toEqual([]);
        expect(await read(root, 'index.js')).toBe('before\n');
        expect(await read(root, 'yarn.lock')).toBe('lock\n');
        expect(await read(root, 'src/health.js')).toBeNull();
        expect(await readUndo(root, home)).toBeNull();
    });

    test('a changed record cannot write or delete outside the project', async () => {
        const { home, root } = await projectAfterRun();
        const other = await createProject({ 'mine.txt': 'mine' });
        const record = (await readUndo(root, home))!;
        const file = path.relative(root, path.join(other, 'mine.txt'));
        const outside = { file, kind: 'created' as const, after: null, kept: true };

        expect(await applyUndo({ ...record, files: [outside] }, home)).toEqual([file]);
        expect(await read(other, 'mine.txt')).toBe('mine');
    });

    test('a folder that became a link cannot lead the copy out of the project', async () => {
        const home = await createProject();
        const root = await createProject({ 'src/a.js': 'before' });
        const other = await createProject({ 'a.js': 'mine' });
        const snapshot = await takeSnapshot(root);
        await startUndo(snapshot, home);
        await fs.writeFile(path.join(root, 'src/a.js'), 'after');
        await saveUndo(snapshot, home);
        await fs.remove(path.join(root, 'src'));
        await fs.symlink(other, path.join(root, 'src'), 'junction');

        expect(await applyUndo((await readUndo(root, home))!, home)).toEqual(['src/a.js']);
        expect(await read(other, 'a.js')).toBe('mine');

        // The copy is kept, so that undo works after the link is gone.
        await fs.remove(path.join(root, 'src'));
        expect(await applyUndo((await readUndo(root, home))!, home)).toEqual([]);
        expect(await read(root, 'src/a.js')).toBe('before');
        expect(await readUndo(root, home)).toBeNull();
    });

    test('never copies files with secrets out of the project', async () => {
        const home = await createProject();
        const root = await createProject({ '.env': 'A=1', 'a.pem': 'key', 'index.js': '' });
        await startUndo(await takeSnapshot(root), home);

        const copies = await fs.readdir(home, { recursive: true });
        const names = copies.map((file) => path.basename(String(file)));
        expect(names).toContain('index.js');
        expect(names).not.toContain('.env');
        expect(names).not.toContain('a.pem');
    });

    test('finds the files changed again after the run', async () => {
        const { home, root } = await projectAfterRun();
        await fs.writeFile(path.join(root, 'index.js'), 'edited by the user\n');

        expect(await findEditedSince((await readUndo(root, home))!)).toEqual(['index.js']);
    });

    test('keeps no record when the run changed nothing', async () => {
        const home = await createProject();
        const root = await createProject({ 'index.js': 'same\n' });
        const snapshot = await takeSnapshot(root);
        await startUndo(snapshot, home);
        await saveUndo(snapshot, home);

        expect(await readUndo(root, home)).toBeNull();
    });

    test.each([
        ['finished', false],
        ['was killed', true],
    ])('keeps the earlier record when a run that %s changed nothing', async (_label, killed) => {
        const { home, root } = await projectAfterRun();
        const earlier = await readUndo(root, home);
        const snapshot = { ...(await takeSnapshot(root)), takenAt: 'later' };
        await startUndo(snapshot, home);
        if (!killed) await saveUndo(snapshot, home);

        expect(await readUndo(root, home)).toEqual(earlier);
        await applyUndo(earlier!, home);
        expect(await read(root, 'index.js')).toBe('before\n');
    });

    test('undoes a file that only a later step of the run changed', async () => {
        const home = await createProject();
        const root = await createProject({ 'index.js': 'a\n', 'flarenet.json': 'old\n' });
        const snapshot = await takeSnapshot(root);
        await startUndo(snapshot, home);
        await fs.writeFile(path.join(root, 'index.js'), 'b\n');
        await saveUndo(snapshot, home);
        await fs.writeFile(path.join(root, 'flarenet.json'), 'new\n');
        await saveUndo(snapshot, home);

        expect(await applyUndo((await readUndo(root, home))!, home)).toEqual([]);
        expect(await read(root, 'flarenet.json')).toBe('old\n');
        expect(await read(root, 'index.js')).toBe('a\n');
    });

    test('never copies a file with secrets out of the project', async () => {
        const home = await createProject();
        const root = await createProject({ '.env': 'SECRET=first\n', 'index.js': 'a\n' });
        const snapshot = await takeSnapshot(root);
        const copies = async () => JSON.stringify(await fs.readdir(home, { recursive: true }));

        await startUndo(snapshot, home);
        expect(await copies()).toContain('index.js');
        expect(await copies()).not.toContain('.env');
        await fs.writeFile(path.join(root, '.env'), 'SECRET=second\n');
        await fs.writeFile(path.join(root, 'index.js'), 'b\n');
        await saveUndo(snapshot, home);

        expect(await copies()).not.toContain('.env');
        expect((await readUndo(root, home))?.files.map(({ file }) => file)).toEqual(['index.js']);
    });

    test('names a changed .env after a run that was killed, because it has no copy', async () => {
        const home = await createProject();
        const root = await createProject({ '.env': 'SECRET=first\n' });
        await startUndo(await takeSnapshot(root), home);
        await fs.writeFile(path.join(root, '.env'), 'SECRET=second\n');

        expect(await applyUndo((await readUndo(root, home))!, home)).toEqual(['.env']);
    });

    test('the command puts the files back with --yes', async () => {
        const { home, root } = await projectAfterRun();
        vi.spyOn(os, 'homedir').mockReturnValue(home);
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

        await undoCommand.parseAsync([root, '--yes'], { from: 'user' });
        vi.restoreAllMocks();

        expect(await read(root, 'index.js')).toBe('before\n');
        expect(await read(root, 'yarn.lock')).toBe('lock\n');
    });
});
