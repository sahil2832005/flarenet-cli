import path from 'node:path';
import fs from 'fs-extra';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { hasCommand } from '../src/utils/fn-util-command.js';
import { createProject } from './fn-util-project.js';

describe('hasCommand', () => {
    afterEach(() => vi.unstubAllEnvs());

    test('finds a command in a folder of PATH', async () => {
        const folder = await createProject();
        const name = process.platform === 'win32' ? 'tool.EXE' : 'tool';
        await fs.outputFile(path.join(folder, name), '');
        vi.stubEnv('PATH', folder);
        vi.stubEnv('PATHEXT', '.EXE');

        expect(hasCommand('tool')).toBe(true);
        expect(hasCommand('other')).toBe(false);
    });
});
