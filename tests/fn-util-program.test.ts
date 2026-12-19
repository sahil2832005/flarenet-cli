import path from 'node:path';
import fs from 'fs-extra';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { findProgram } from '../src/utils/fn-util-program.js';
import { createProject } from './fn-util-project.js';

const FILE = process.platform === 'win32' ? 'tool.cmd' : 'tool';

async function addTool(folder: string): Promise<string> {
    await fs.outputFile(path.join(folder, FILE), '', { mode: 0o755 });
    return path.join(folder, FILE);
}

describe('findProgram', () => {
    afterEach(() => vi.unstubAllEnvs());

    test('returns the full path of a program on PATH', async () => {
        const folder = await createProject();
        const tool = await addTool(folder);
        vi.stubEnv('PATH', folder);

        expect(findProgram('tool')).toBe(tool);
        expect(findProgram('other')).toBeNull();
    });

    test('never returns a program of the project', async () => {
        const root = await createProject();
        const bin = path.join(root, 'node_modules', '.bin');
        await addTool(root);
        await addTool(bin);
        vi.spyOn(process, 'cwd').mockReturnValue(root);
        // An empty folder and a dot stand for the current folder, and npx adds .bin.
        vi.stubEnv('PATH', ['', '.', bin].join(path.delimiter));

        expect(findProgram('tool')).toBeNull();
        vi.restoreAllMocks();
    });
});
