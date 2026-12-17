import path from 'node:path';
import fs from 'fs-extra';
import { describe, expect, test } from 'vitest';
import { executeTool } from '../src/agent/fn-agent-tools.js';
import { createProject } from './fn-util-project.js';

describe('executeTool', () => {
    test('writes and reads a file', async () => {
        const root = await createProject();
        const input = { path: 'src/a.js', content: 'x();' };

        await executeTool({ name: 'write_file', input }, root);
        const result = await executeTool({ name: 'read_file', input }, root);

        expect(result).toEqual({ success: true, output: 'x();' });
    });

    test('hides node_modules in a directory listing', async () => {
        const root = await createProject({ 'a.js': '', 'node_modules/b.js': '' });
        const result = await executeTool({ name: 'list_files', input: {} }, root);

        expect(result.output).toBe('f a.js');
    });

    test('does not write outside the project', async () => {
        const root = await createProject();
        const outside = `${root}-outside.js`;
        const input = { path: `../${path.basename(outside)}`, content: 'x' };

        const result = await executeTool({ name: 'write_file', input }, root);

        expect(result.success).toBe(false);
        expect(result.output).toContain('Path traversal blocked');
        expect(await fs.pathExists(outside)).toBe(false);
    });

    test('leaves flarenet.json to the CLI', async () => {
        const root = await createProject();
        const input = { path: './flarenet.json', content: '{}' };

        const result = await executeTool({ name: 'write_file', input }, root);

        expect(result.success).toBe(false);
        expect(await fs.pathExists(path.join(root, 'flarenet.json'))).toBe(false);
    });

    test.each(['rm -rf .', 'node -e "x()"', 'npm publish', 'curl example.com'])(
        'does not run "%s"',
        async (command) => {
            const root = await createProject();
            const result = await executeTool({ name: 'run_command', input: { command } }, root);

            expect(result.success).toBe(false);
            expect(result.output).toContain('Command not allowed');
        },
    );

    test('runs an allowed command', async () => {
        const root = await createProject({ 'a.js': 'console.log("done");' });
        const input = { command: 'node a.js' };

        expect(await executeTool({ name: 'run_command', input }, root)).toEqual({
            success: true,
            output: 'done',
        });
    });
});
