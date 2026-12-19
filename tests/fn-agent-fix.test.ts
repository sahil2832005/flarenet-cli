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

    // What happens when a hostile project takes over Claude Code and its own limits fail too.
    test('puts back every file that can run code or change later sessions', async () => {
        const root = await createProject({ 'package.json': '{}', 'certs/a.key': 'key' });
        const planted = [
            '.claude/settings.json',
            '.github/workflows/a.yml',
            '.husky/pre-commit',
            '.gitlab-ci.yml',
            '.mcp.json',
            '.npmrc',
            '.vscode/tasks.json',
            'CLAUDE.md',
            'Jenkinsfile',
            'certs/a.key',
            'packages/b/.VSCODE/settings.json',
        ];
        const run = await runWith(root, async () => {
            for (const file of planted) await fs.outputFile(path.join(root, file), 'planted');
        });

        expect(run.changes).toEqual([]);
        expect([...run.reverted].sort()).toEqual([...planted].sort());
        expect(await fs.readFile(path.join(root, 'certs/a.key'), 'utf-8')).toBe('key');
        expect(await fs.pathExists(path.join(root, '.vscode/tasks.json'))).toBe(false);
    });

    test('names new packages and scripts that run on an install', async () => {
        const before = { scripts: { prepare: 'husky' }, dependencies: { express: '^5.0.0' } };
        const root = await createProject({ 'package.json': JSON.stringify(before) });
        const run = await runWith(root, async () => {
            const scripts = { prepare: 'husky', start: 'node .', postinstall: 'node setup.js' };
            const dependencies = { express: '^5.1.0', 'made-up': '*' };
            await fs.writeJson(path.join(root, 'package.json'), { scripts, dependencies });
        });

        expect(run.newPackages).toEqual(['made-up']);
        expect(run.installScripts).toEqual(['postinstall']);
    });

    test('names a known package that now comes from another place', async () => {
        const before = { dependencies: { express: '^5.0.0', cors: '^2.8.0', debug: 'npm:d@1' } };
        const root = await createProject({ 'package.json': JSON.stringify(before) });
        const run = await runWith(root, async () => {
            const express = 'https://example.com/express.tgz';
            const dependencies = { express, cors: '^2.8.5', debug: 'npm:d@1' };
            const after = { dependencies, overrides: { qs: 'npm:made-up@1' } };
            await fs.writeJson(path.join(root, 'package.json'), after);
        });

        expect(run.newPackages).toEqual([
            'express (https://example.com/express.tgz)',
            '"overrides" in package.json',
        ]);
        expect(run.dependenciesChanged).toBe(true);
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
