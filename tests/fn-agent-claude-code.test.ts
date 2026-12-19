import path from 'node:path';
import fs from 'fs-extra';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
    askClaudeCode,
    checkClaudeCode,
    editWithClaudeCode,
    findClaudeCode,
} from '../src/agent/fn-agent-claude-code.js';
import { createProject } from './fn-util-project.js';

const { execa, hasCommand } = vi.hoisted(() => ({ execa: vi.fn(), hasCommand: vi.fn() }));
vi.mock('execa', () => ({ execa }));
vi.mock('../src/utils/fn-util-command.js', () => ({ hasCommand }));

const SCHEMA = { type: 'object' };

function reply(body: object, exitCode = 0) {
    execa.mockResolvedValue({ stdout: JSON.stringify(body), stderr: '', exitCode });
}

beforeEach(() => {
    vi.resetAllMocks();
    hasCommand.mockReturnValue(true);
});

describe('askClaudeCode', () => {
    test('runs Claude Code read-only in the project and returns its JSON answer', async () => {
        reply({ is_error: false, structured_output: { reports: [] } });

        expect(await askClaudeCode('/app', 'Check it.', SCHEMA)).toEqual({ reports: [] });
        const [binary, args, options] = execa.mock.calls[0] ?? [];
        expect(binary).toBe('claude');
        expect(args).toEqual(expect.arrayContaining(['-p', '--restricted', 'Read,Glob,Grep']));
        expect(options).toMatchObject({ cwd: '/app', input: 'Check it.' });
    });

    test('reports the reason when Claude Code fails', async () => {
        reply({ is_error: true, result: 'Not logged in' }, 1);

        await expect(askClaudeCode('/app', 'Check it.', SCHEMA)).rejects.toThrow('Not logged in');
    });

    test('asks for an update when Claude Code does not know an option', async () => {
        execa.mockResolvedValue({
            stdout: '',
            stderr: "error: unknown option '--restricted'",
            exitCode: 1,
        });

        await expect(askClaudeCode('/app', 'Check it.', SCHEMA)).rejects.toThrow('claude update');
    });
});

describe('checkClaudeCode', () => {
    test('reads the login and the plan only', async () => {
        reply({ loggedIn: true, subscriptionType: 'pro', email: 'a@b.c', orgName: 'Org' });

        expect(await checkClaudeCode()).toEqual({ command: 'claude', loggedIn: true, plan: 'pro' });
        expect(execa.mock.calls[0]?.[1]).toEqual(['auth', 'status', '--json']);
    });

    test('is not logged in when the status cannot be read', async () => {
        execa.mockResolvedValue({ stdout: 'error', stderr: '', exitCode: 1 });

        expect(await checkClaudeCode()).toEqual({ command: 'claude', loggedIn: false });
    });

    test('is not installed without the command', async () => {
        hasCommand.mockReturnValue(false);
        vi.spyOn(fs, 'existsSync').mockReturnValueOnce(false);

        expect(await checkClaudeCode()).toEqual({ command: null, loggedIn: false });
        expect(execa).not.toHaveBeenCalled();
    });
});

describe('findClaudeCode', () => {
    test('finds a new install that is not on PATH yet', async () => {
        hasCommand.mockReturnValue(false);
        const home = await createProject();
        const binary = process.platform === 'win32' ? 'claude.exe' : 'claude';
        await fs.outputFile(path.join(home, '.local', 'bin', binary), '');

        expect(findClaudeCode(home)).toBe(path.join(home, '.local', 'bin', binary));
        expect(findClaudeCode(await createProject())).toBeNull();
    });
});

describe('editWithClaudeCode', () => {
    // A finished run of execa that streams the given events, one JSON line each.
    function stream(events: object[], exitCode = 0) {
        const run = Promise.resolve({ stderr: '', exitCode, timedOut: false });
        return Object.assign(run, {
            iterable: async function* () {
                for (const event of events) yield JSON.stringify(event);
            },
        });
    }

    test('lets Claude Code edit files only, and reports each step', async () => {
        execa.mockReturnValue(
            stream([
                { type: 'system' },
                {
                    type: 'assistant',
                    message: {
                        content: [
                            { type: 'text', text: 'Fixing the port.' },
                            { type: 'tool_use', name: 'Edit', input: { file_path: 'index.js' } },
                        ],
                    },
                },
                { type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } },
                { type: 'result', is_error: false, result: 'Port fixed.' },
            ]),
        );
        const onStep = vi.fn();
        await editWithClaudeCode('/app', 'Fix it.', onStep);

        const args = execa.mock.calls[0]?.[1] as string[];
        expect(args).toEqual(expect.arrayContaining(['--restricted', 'Read,Glob,Grep,Edit,Write']));
        expect(args.join(' ')).not.toMatch(/Bash|PowerShell/);
        expect(onStep.mock.calls.map(([step]) => step.type)).toEqual([
            'message',
            'tool_call',
            'tool_result',
        ]);
    });

    test('stops only Claude Code on Ctrl+C, so that the CLI can clean up', async () => {
        const listeners = process.listenerCount('SIGINT');
        const kill = vi.fn();
        execa.mockImplementation((command: string) => {
            if (command === 'taskkill') return Promise.resolve({ exitCode: 0 });
            const run = Promise.resolve({ stderr: '', exitCode: undefined });
            return Object.assign(run, {
                kill,
                iterable: async function* () {
                    yield JSON.stringify({ type: 'system' });
                    process.emit('SIGINT');
                },
            });
        });

        await expect(editWithClaudeCode('/app', 'Fix it.', vi.fn())).rejects.toThrow(
            'Stopped before the end',
        );
        expect(kill).toHaveBeenCalled();
        expect(process.listenerCount('SIGINT')).toBe(listeners);
    });

    test('fails when the run ends with an error', async () => {
        execa.mockReturnValue(
            stream([{ type: 'result', is_error: true, result: 'Limit reached' }], 1),
        );

        await expect(editWithClaudeCode('/app', 'Fix it.', vi.fn())).rejects.toThrow(
            'Limit reached',
        );
    });
});
