import path from 'node:path';
import fs from 'fs-extra';
import { describe, expect, test, vi } from 'vitest';
import { runAgent } from '../src/agent/index.js';
import { takeSnapshot } from '../src/utils/fn-util-snapshot.js';
import { createProject, scanWith } from './fn-util-project.js';

const { editWithClaudeCode } = vi.hoisted(() => ({ editWithClaudeCode: vi.fn() }));
vi.mock('../src/agent/fn-agent-claude-code.js', () => ({ editWithClaudeCode }));
vi.spyOn(console, 'log').mockImplementation(() => undefined);

// Runs the agent on a project, with the given edits as what Claude Code does.
async function runWith(root: string, edit: () => Promise<void>) {
    editWithClaudeCode.mockImplementation(edit);
    return runAgent(await scanWith(), await takeSnapshot(root));
}

describe('runAgent', () => {
    test('puts flarenet.json back when Claude Code changes it', async () => {
        const root = await createProject({
            'flarenet.json': '{"version":1}',
            'package.json': '{}',
        });
        const run = await runWith(root, async () => {
            await fs.writeFile(path.join(root, 'flarenet.json'), '{"version":2}');
        });

        expect(run.reverted).toEqual(['flarenet.json']);
        expect(await fs.readFile(path.join(root, 'flarenet.json'), 'utf-8')).toBe('{"version":1}');
    });

    test('removes a flarenet.json that Claude Code creates, even when it fails', async () => {
        const root = await createProject({ 'package.json': '{}' });
        const failing = runWith(root, async () => {
            await fs.writeFile(path.join(root, 'flarenet.json'), '{}');
            throw new Error('Limit reached');
        });

        await expect(failing).rejects.toThrow('Limit reached');
        expect(await fs.pathExists(path.join(root, 'flarenet.json'))).toBe(false);
    });

    test('puts .env back and reports the other changes', async () => {
        const root = await createProject({
            'package.json': '{}',
            '.env': 'SECRET=1\n',
            'index.js': "console.log('a');\n",
        });
        const run = await runWith(root, async () => {
            await fs.writeFile(path.join(root, '.env'), 'SECRET=2\n');
            await fs.writeFile(path.join(root, 'index.js'), "console.log('b');\n");
            await fs.writeFile(path.join(root, 'health.js'), 'module.exports = {};\n');
        });

        expect(run.reverted).toEqual(['.env']);
        expect(await fs.readFile(path.join(root, '.env'), 'utf-8')).toBe('SECRET=1\n');
        expect(run.changes.map(({ file, kind }) => [file, kind])).toEqual([
            ['health.js', 'created'],
            ['index.js', 'changed'],
        ]);
    });

    test.each([
        ['a new dependency', '{"dependencies":{"cors":"^2.8.5"}}', true],
        ['a new script only', '{"scripts":{"start":"node index.js"}}', false],
    ])('tells whether the lockfile must change after %s', async (_label, content, changed) => {
        const root = await createProject({ 'package.json': '{}' });
        const run = await runWith(root, async () => {
            await fs.writeFile(path.join(root, 'package.json'), content);
        });

        expect(run.dependenciesChanged).toBe(changed);
    });
});
