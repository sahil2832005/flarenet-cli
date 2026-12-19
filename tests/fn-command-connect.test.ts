import { beforeEach, describe, expect, test, vi } from 'vitest';
import { connectCommand } from '../src/commands/fn-command-connect.js';

const { execa, findProgram } = vi.hoisted(() => ({ execa: vi.fn(), findProgram: vi.fn() }));
vi.mock('execa', () => ({ execa }));
vi.mock('../src/utils/fn-util-program.js', () => ({ findProgram, PROGRAM_ENV: {} }));

// Runs connect with the given login status and returns what it printed.
async function connect(status: object, version = '2.1.352'): Promise<string> {
    execa.mockImplementation(async (_command: string, args: string[]) => ({
        stdout: args.includes('--version') ? version : JSON.stringify(status),
    }));
    const printed: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((text: unknown) => printed.push(String(text)));
    vi.spyOn(process.stdout, 'write').mockImplementation((text: string | Uint8Array) => {
        printed.push(String(text));
        return true;
    });
    await connectCommand.parseAsync([], { from: 'user' });
    vi.mocked(console.log).mockRestore();
    vi.mocked(process.stdout.write).mockRestore();
    return printed.join('');
}

describe('connect', () => {
    beforeEach(() => {
        execa.mockReset();
        findProgram.mockReturnValue('/bin/claude');
        process.exitCode = undefined;
    });

    test('never starts a login, and says where to sign in', async () => {
        const printed = await connect({ loggedIn: false });

        expect(printed).toContain('you are not signed in');
        expect(execa.mock.calls.map(([, args]) => args)).toEqual([
            ['--version'],
            ['--restricted', 'auth', 'status', '--json'],
        ]);
        expect(process.exitCode).toBe(1);
        process.exitCode = undefined;
    });

    test('asks for an update of an old version', async () => {
        expect(await connect({ loggedIn: true }, '2.1.100')).toContain('claude update');
        expect(process.exitCode).toBe(1);
        process.exitCode = undefined;
    });

    test.each([
        ['a plan', { subscriptionType: 'pro' }, 'It runs on your Claude pro plan.'],
        [
            'an API key',
            { subscriptionType: 'pro', apiKeySource: 'ANTHROPIC_API_KEY' },
            'your API key (ANTHROPIC_API_KEY), which Anthropic bills per use',
        ],
        ['another login', { authMethod: 'third_party' }, 'your Claude Code account'],
    ])('accepts %s, and says what it runs on', async (_name, login, text) => {
        expect(await connect({ loggedIn: true, ...login })).toContain(text);
        expect(process.exitCode).toBeUndefined();
    });
});
