import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
    askClaudeCode,
    checkClaudeCode,
    editWithClaudeCode,
    dataNoticeOf,
    findClaudeCode,
    isPersonalPlan,
} from '../src/agent/fn-agent-claude-code.js';
import { createProject } from './fn-util-project.js';

const CLAUDE = '/bin/claude';
const { execa, findProgram } = vi.hoisted(() => ({ execa: vi.fn(), findProgram: vi.fn() }));
vi.mock('execa', () => ({ execa }));
vi.mock('../src/utils/fn-util-program.js', () => ({ findProgram, PROGRAM_ENV: { SAFE: '1' } }));

const VERSION = { stdout: '2.1.352 (Claude Code)', stderr: '', exitCode: 0 };
const SCHEMA = { type: 'object' };

function reply(body: object, exitCode = 0) {
    execa.mockResolvedValue({ stdout: JSON.stringify(body), stderr: '', exitCode });
}

beforeEach(() => {
    vi.resetAllMocks();
    findProgram.mockReturnValue(CLAUDE);
});

describe('askClaudeCode', () => {
    test('runs Claude Code read-only in the project and returns its JSON answer', async () => {
        reply({ is_error: false, structured_output: { reports: [] } });

        expect(await askClaudeCode('/app', 'Check it.', SCHEMA)).toEqual({ reports: [] });
        const [binary, args, options] = execa.mock.calls[0] ?? [];
        expect(binary).toBe(CLAUDE);
        expect(args).toEqual(expect.arrayContaining(['-p', '--restricted', 'Read,Glob,Grep']));
        expect(options).toMatchObject({ cwd: '/app', env: { SAFE: '1' }, input: 'Check it.' });
    });

    test('reports the reason when Claude Code fails', async () => {
        reply({ is_error: true, result: 'Not logged in' }, 1);

        await expect(askClaudeCode('/app', 'Check it.', SCHEMA)).rejects.toThrow('Not logged in');
    });
});

describe('files with secrets', () => {
    test('are hidden from Claude Code, also in folders and with an unusual name', async () => {
        reply({ is_error: false, structured_output: {} });
        const root = await createProject({
            'api/.env.production': 'A=1',
            '.env (copy)': 'A=1',
            '.env.example': 'A=',
        });

        await askClaudeCode(root, 'Check it.', SCHEMA);
        const args = execa.mock.calls[0]?.[1] as string[];
        const rules = args.slice(args.indexOf('--disallowedTools') + 1);
        expect(rules).toEqual(
            expect.arrayContaining([
                'Read(**/.env)',
                'Read(**/*.pem)',
                'Read(**/.env.production)',
                'Read(**/.env??copy?)',
            ]),
        );
        expect(rules).not.toContain('Read(**/.env.example)');
    });

    test('include keys and passwords with other common names', async () => {
        reply({ is_error: false, structured_output: {} });
        const names = [
            'id_rsa',
            '.netrc',
            'credentials.json',
            'prod.tfvars',
            'service-account.json',
        ];
        const root = await createProject(Object.fromEntries(names.map((name) => [name, 'A'])));

        await askClaudeCode(root, 'Check it.', SCHEMA);
        const rules = names.map((name) => `Read(**/${name})`);
        expect(execa.mock.calls[0]?.[1]).toEqual(expect.arrayContaining(rules));
    });

    test('stop the run when there are too many to deny each one', async () => {
        const names = Array.from({ length: 80 }, (_, index) => `.env.${'a'.repeat(140)}${index}`);
        const root = await createProject(Object.fromEntries(names.map((name) => [name, 'A=1'])));

        const run = askClaudeCode(root, 'Check it.', SCHEMA);
        await expect(run).rejects.toThrow('too many files with secrets');
        expect(execa.mock.calls.filter(([command]) => command === CLAUDE)).toEqual([]);
    });
});

describe('folders that the CLI does not compare', () => {
    test('cannot be edited, because a change there would stay hidden', async () => {
        reply({ is_error: false, structured_output: {} });
        await askClaudeCode(await createProject(), 'Check it.', SCHEMA);

        const rules = ['Edit(**/node_modules/**)', 'Edit(**/.git/**)', 'Edit(/dist/**)'];
        expect(execa.mock.calls[0]?.[1]).toEqual(expect.arrayContaining(rules));
    });
});

describe('dataNoticeOf', () => {
    const login = { command: CLAUDE, loggedIn: true };

    test('names the training setting for a personal plan only', () => {
        const key = { ...login, plan: 'pro', apiKeySource: 'ANTHROPIC_API_KEY' };

        expect(dataNoticeOf({ ...login, plan: 'max' })).toContain('data-privacy-controls');
        expect(dataNoticeOf({ ...login, plan: 'team' })).not.toContain('data-privacy-controls');
        expect(dataNoticeOf(key)).not.toContain('data-privacy-controls');
        expect(isPersonalPlan(key)).toBe(false);
    });

    test('does not say Anthropic alone when the login can be a cloud provider', () => {
        expect(dataNoticeOf(login)).toContain('Anthropic or your cloud provider');
    });
});

describe('checkClaudeCode', () => {
    test('reads the login and the plan only, and not the settings of the project', async () => {
        execa.mockResolvedValueOnce(VERSION);
        reply({ loggedIn: true, subscriptionType: 'pro', email: 'a@b.c', orgName: 'Org' });

        expect(await checkClaudeCode()).toEqual({ command: CLAUDE, loggedIn: true, plan: 'pro' });
        const [, args, options] = execa.mock.calls[1] ?? [];
        expect(args).toEqual(['--restricted', 'auth', 'status', '--json']);
        expect(options.cwd).toBe(os.homedir());
    });

    test.each(['2.1.250 (Claude Code)', '1.0.0', 'unknown'])(
        'does not use version %s, which has known security holes',
        async (stdout) => {
            execa.mockResolvedValue({ stdout, stderr: '', exitCode: 0 });

            const status = { command: CLAUDE, outdated: true, loggedIn: false };
            expect(await checkClaudeCode()).toEqual(status);
        },
    );

    test('is not logged in when the status cannot be read', async () => {
        execa.mockResolvedValueOnce(VERSION);
        execa.mockResolvedValue({ stdout: 'error', stderr: '', exitCode: 1 });

        expect(await checkClaudeCode()).toEqual({ command: CLAUDE, loggedIn: false });
    });

    test('is not installed without the command', async () => {
        findProgram.mockReturnValue(null);
        vi.spyOn(fs, 'existsSync').mockReturnValueOnce(false);

        expect(await checkClaudeCode()).toEqual({ command: null, loggedIn: false });
        expect(execa).not.toHaveBeenCalled();
    });
});

describe('findClaudeCode', () => {
    test('finds a new install that is not on PATH yet', async () => {
        findProgram.mockReturnValue(null);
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
        findProgram.mockImplementation((name: string) => `/bin/${name}`);
        execa.mockImplementation((command: string) => {
            if (command !== CLAUDE) return Promise.resolve({ exitCode: 0 });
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
