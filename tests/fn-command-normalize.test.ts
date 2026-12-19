import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { normalizeCommand } from '../src/commands/fn-command-normalize.js';
import { readUndo } from '../src/utils/fn-util-undo.js';
import { createProject, READY_PACKAGE, SERVER } from './fn-util-project.js';

const { editWithClaudeCode } = vi.hoisted(() => ({ editWithClaudeCode: vi.fn() }));
vi.mock('../src/agent/fn-agent-claude-code.js', () => ({
    accountOf: () => 'your Claude pro plan',
    dataNoticeOf: () => 'It sends the code.',
    isPersonalPlan: () => true,
    askClaudeCode: vi.fn(),
    checkClaudeCode: vi.fn(async () => ({ command: 'claude', loggedIn: true })),
    editWithClaudeCode,
}));

const LOCKFILES = ['package-lock.json', 'yarn.lock'];

// Runs normalize on a project and returns what it printed.
async function normalize(root: string, ...options: string[]): Promise<string> {
    const printed: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((text: unknown) => printed.push(String(text)));
    vi.spyOn(process.stdout, 'write').mockImplementation((text: string | Uint8Array) => {
        printed.push(String(text));
        return true;
    });
    await normalizeCommand.parseAsync([root, ...options], { from: 'user' });
    vi.restoreAllMocks();
    return printed.join('');
}

describe('normalize', () => {
    afterEach(() => {
        process.exitCode = undefined;
    });

    test.each([
        ['a syntax error', { 'index.js': `${SERVER}\nconst = ;` }, 'Fix the syntax errors first.'],
        [
            'a part FlareNet does not host',
            { 'index.js': `${SERVER}\nrequire('kafkajs');` },
            'FlareNet cannot host this project yet.',
        ],
    ])('stops on %s before it deletes a lockfile', async (_name, files, reason) => {
        const root = await createProject({
            'package.json': JSON.stringify(READY_PACKAGE),
            'package-lock.json': '{}',
            'yarn.lock': '',
            ...files,
        });

        const printed = await normalize(root);

        expect(printed).toContain(`${reason} No file was changed.`);
        expect(printed).not.toContain('More than one lockfile:');
        expect(process.exitCode).toBe(1);
        for (const file of LOCKFILES) expect(fs.existsSync(path.join(root, file))).toBe(true);
    });

    // Last, because the parsed --yes stays on the command.
    test('shows the changes, warns about new tables, and keeps all of it for undo', async () => {
        const home = await createProject();
        const root = await createProject({
            'package.json': JSON.stringify(READY_PACKAGE),
            'package-lock.json': '{}',
            'index.js': SERVER.replace(/^app\.get\('\/health'.*$/m, ''),
        });
        editWithClaudeCode.mockImplementation(async () => {
            await fs.writeFile(path.join(root, 'index.js'), SERVER);
            await fs.outputFile(path.join(root, 'migrations/001.sql'), 'CREATE TABLE a (b int);');
            const pkg = { ...READY_PACKAGE, dependencies: { express: '^5.0.0', cors: '^2.8.5' } };
            await fs.writeJson(path.join(root, 'package.json'), pkg);
        });
        const homedir = vi.spyOn(os, 'homedir').mockReturnValue(home);

        const printed = await normalize(root, '--yes');

        expect(printed).toContain('Claude Code runs on your Claude pro plan.');
        expect(printed).toContain('It sends the code.');
        expect(printed).toContain('For CI, use an Anthropic API key.');
        expect(printed).toContain('Claude Code changed 3 files');
        expect(printed).toContain('wrote the database tables from your code: migrations/001.sql');
        expect(printed).toContain('Commit it and push. First run npm install');
        const record = await readUndo(root, home);
        expect(record?.files.map(({ file, kind }) => [file, kind])).toEqual([
            ['flarenet.json', 'created'],
            ['index.js', 'changed'],
            ['migrations/001.sql', 'created'],
            ['package.json', 'changed'],
        ]);
        homedir.mockRestore();
    });
});
