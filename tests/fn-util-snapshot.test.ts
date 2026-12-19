import path from 'node:path';
import { execa } from 'execa';
import fs from 'fs-extra';
import { describe, expect, test } from 'vitest';
import {
    findChanges,
    isProtected,
    isSecretFile,
    restoreFiles,
    takeSnapshot,
} from '../src/utils/fn-util-snapshot.js';
import { createProject } from './fn-util-project.js';

describe('snapshot', () => {
    test('finds changed, created and deleted files with their size in lines', async () => {
        const root = await createProject({
            'src/app.js': 'a\nb\nc\n',
            'src/old.js': 'x\n',
            'node_modules/lib/index.js': 'skipped\n',
        });
        const snapshot = await takeSnapshot(root);

        await fs.writeFile(path.join(root, 'src/app.js'), 'a\nB\nc\nd\n');
        await fs.remove(path.join(root, 'src/old.js'));
        await fs.outputFile(path.join(root, 'src/health.js'), 'h\n');
        await fs.writeFile(path.join(root, 'node_modules/lib/index.js'), 'changed\n');

        const changes = await findChanges(snapshot);
        expect(
            changes.map(({ file, kind, added, removed }) => [file, kind, added, removed]),
        ).toEqual([
            ['src/app.js', 'changed', 2, 1],
            ['src/health.js', 'created', 1, 0],
            ['src/old.js', 'deleted', 0, 1],
        ]);
    });

    test('finds no change when a file is written again with the same content', async () => {
        const root = await createProject({ 'index.js': 'same\n' });
        const snapshot = await takeSnapshot(root);
        await fs.writeFile(path.join(root, 'index.js'), 'same\n');

        expect(await findChanges(snapshot)).toEqual([]);
    });

    test('puts back changed and deleted files, and removes created ones', async () => {
        const root = await createProject({ 'index.js': 'before\n', 'yarn.lock': 'lock\n' });
        const snapshot = await takeSnapshot(root);
        await fs.writeFile(path.join(root, 'index.js'), 'after\n');
        await fs.remove(path.join(root, 'yarn.lock'));
        await fs.outputFile(path.join(root, 'src/new.js'), 'new\n');

        const missing = await restoreFiles(snapshot, ['index.js', 'yarn.lock', 'src/new.js']);

        expect(missing).toEqual([]);
        expect(await findChanges(snapshot)).toEqual([]);
    });

    test('leaves out a link to a folder', async () => {
        const root = await createProject({ 'src/app.js': 'a\n' });
        await fs.symlink(path.join(root, 'src'), path.join(root, 'linked'), 'junction');

        expect([...(await takeSnapshot(root)).files.keys()]).toEqual(['src/app.js']);
    });

    test('follows an output folder only when its files are in git', async () => {
        const root = await createProject({ 'build/tool.js': 'a\n', 'dist/app.js': 'a\n' });
        await execa('git', ['init', '-q'], { cwd: root });
        await execa('git', ['add', 'build'], { cwd: root });
        const snapshot = await takeSnapshot(root);
        await fs.writeFile(path.join(root, 'build/tool.js'), 'b\n');
        await fs.writeFile(path.join(root, 'dist/app.js'), 'b\n');

        expect((await findChanges(snapshot)).map(({ file }) => file)).toEqual(['build/tool.js']);
    });

    test.each([
        ['.env', true],
        ['.env.production', true],
        ['config/.env.local', true],
        ['package-lock.json', true],
        ['api/pnpm-lock.yaml', true],
        ['flarenet.json', true],
        ['.github/workflows/ci.yml', true],
        ['.env.example', false],
        ['src/env.ts', false],
        ['package.json', false],
        ['docs/flarenet.json', false],
    ])('%s is protected: %s', (file, expected) => {
        expect(isProtected(file)).toBe(expected);
    });

    test.each([
        ['.yarnrc.yml', true],
        ['.git-credentials', true],
        ['.dev.vars', true],
        ['local.settings.json', true],
        ['keys/client_secret_1.json', true],
        ['app-credentials.json', true],
        ['AuthKey.p8', true],
        ['prod.tfvars.json', true],
        ['k8s/secrets.yaml', true],
        ['src/credentials.ts', false],
        ['src/secrets.js', false],
        ['tsconfig.json', false],
    ])('%s holds secrets: %s', (file, expected) => {
        expect(isSecretFile(file)).toBe(expected);
    });
});
