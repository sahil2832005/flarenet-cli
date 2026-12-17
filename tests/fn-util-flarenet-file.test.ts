import path from 'node:path';
import fs from 'fs-extra';
import { describe, expect, test } from 'vitest';
import { findConfigBlocker, writeFlarenetFile } from '../src/utils/fn-util-flarenet-file.js';
import { createProject, packageWith, scanWith } from './fn-util-project.js';

describe('flarenet.json file', () => {
    test('writes the config with 4-space indent', async () => {
        const root = await createProject();
        const { config } = await scanWith();

        expect(await writeFlarenetFile(root, config)).toBe('created');
        const content = await fs.readFile(path.join(root, 'flarenet.json'), 'utf-8');
        expect(content).toBe(`${JSON.stringify(config, null, 4)}\n`);
    });

    test('tells when the file is already up to date', async () => {
        const root = await createProject();
        const { config } = await scanWith();
        await writeFlarenetFile(root, config);

        expect(await writeFlarenetFile(root, config)).toBe('unchanged');
        expect(await writeFlarenetFile(root, { ...config, health: '/ping' })).toBe('updated');
    });

    test('can be written for a project that follows every rule', async () => {
        expect(findConfigBlocker(await scanWith())).toBeNull();
    });

    test.each([
        ['a critical issue', { 'index.js': "require('express')().listen(3000);" }, 'critical'],
        [
            'an open question',
            { 'package.json': packageWith({ engines: { node: '16.x' } }) },
            'question',
        ],
        ['a part FlareNet does not host', { 'db.js': "require('kafkajs');" }, 'cannot host'],
    ])('is not written with %s', async (_name, files, reason) => {
        expect(findConfigBlocker(await scanWith(files))).toContain(reason);
    });
});
