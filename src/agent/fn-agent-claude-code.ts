import { execa } from 'execa';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import type { AgentStep, StepHandler } from '../types/fn-type-agent.js';
import { hasCommand } from '../utils/fn-util-command.js';

const REVIEW_TIMEOUT_MS = 300_000;
const FIX_TIMEOUT_MS = 1_200_000;
const STATUS_TIMEOUT_MS = 20_000;
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
const READ_TOOLS = ['Read', 'Glob', 'Grep'];
// No tool runs commands, so Claude Code never installs or runs the code of the project.
const EDIT_TOOLS = [...READ_TOOLS, 'Edit', 'Write'];

/** What Claude Code may do: only read the project, or also edit its files. */
type Access = 'read' | 'edit';

/** The official installer of Claude Code for this platform. */
export const INSTALL_COMMAND =
    process.platform === 'win32'
        ? 'irm https://claude.ai/install.ps1 | iex'
        : 'curl -fsSL https://claude.ai/install.sh | bash';

export interface ClaudeCodeStatus {
    /** The command that runs Claude Code, or null when it is not installed. */
    command: string | null;
    loggedIn: boolean;
    /** Plan of the account, such as "pro". The email and organization are never read. */
    plan?: string;
}

interface ClaudeCodeReply {
    is_error?: boolean;
    result?: string;
    structured_output?: unknown;
}

// One line of the stream-json output.
interface StreamEvent extends ClaudeCodeReply {
    type?: string;
    message?: { content?: ContentBlock[] };
}

interface ContentBlock {
    type?: string;
    text?: string;
    name?: string;
    input?: Record<string, unknown>;
    is_error?: boolean;
    content?: unknown;
}

/** Finds the claude command: on PATH, or where the official installer puts it. */
export function findClaudeCode(home = os.homedir()): string | null {
    if (hasCommand('claude')) return 'claude';
    // A new install is on PATH only in a new terminal.
    const binary = process.platform === 'win32' ? 'claude.exe' : 'claude';
    const file = path.join(home, '.local', 'bin', binary);
    return fs.existsSync(file) ? file : null;
}

/** Checks that Claude Code is installed and logged in to an account. */
export async function checkClaudeCode(): Promise<ClaudeCodeStatus> {
    const command = findClaudeCode();
    if (!command) return { command: null, loggedIn: false };

    const { stdout } = await execa(command, ['auth', 'status', '--json'], {
        reject: false,
        timeout: STATUS_TIMEOUT_MS,
    });
    const status = parseJson(stdout) as { loggedIn?: unknown; subscriptionType?: unknown } | null;
    const plan = status?.subscriptionType;
    return {
        command,
        loggedIn: status?.loggedIn === true,
        ...(typeof plan === 'string' && { plan }),
    };
}

/** Runs the login of Claude Code in this terminal. Returns true when it succeeds. */
export async function loginClaudeCode(command: string): Promise<boolean> {
    const { exitCode } = await execa(command, ['auth', 'login'], {
        stdio: 'inherit',
        reject: false,
    });
    return exitCode === 0;
}

/** Asks Claude Code about a project, read-only. Returns its answer in the given JSON form. */
export async function askClaudeCode(
    projectPath: string,
    prompt: string,
    schema: object,
): Promise<unknown> {
    const args = [...optionsFor('read'), '--output-format', 'json'];
    const { stdout, stderr, exitCode, timedOut } = await execa(
        requireClaudeCode(),
        [...args, '--json-schema', JSON.stringify(schema)],
        { cwd: projectPath, input: prompt, timeout: REVIEW_TIMEOUT_MS, reject: false },
    );
    if (timedOut) throw new Error(`Claude Code took longer than ${REVIEW_TIMEOUT_MS / 1000}s`);

    const reply = parseJson(stdout) as ClaudeCodeReply | null;
    if (exitCode === 0 && reply && !reply.is_error && reply.structured_output !== undefined) {
        return reply.structured_output;
    }
    throw failure(reply, stderr, exitCode);
}

/** Lets Claude Code edit the files of a project, and reports each step. */
export async function editWithClaudeCode(
    projectPath: string,
    prompt: string,
    onStep: StepHandler,
): Promise<void> {
    const args = [...optionsFor('edit'), '--output-format', 'stream-json', '--verbose'];
    const run = execa(requireClaudeCode(), args, {
        cwd: projectPath,
        input: prompt,
        reject: false,
    });

    // Stops only Claude Code, so that the CLI can still put files back and save the undo copy.
    let stopReason = '';
    const stop = (reason: string) => {
        stopReason ||= reason;
        void stopProcess(run);
    };
    const onSignal = () => stop('Stopped before the end');
    const timer = setTimeout(
        () => stop(`Claude Code took longer than ${FIX_TIMEOUT_MS / 60_000} min`),
        FIX_TIMEOUT_MS,
    );
    for (const signal of STOP_SIGNALS) process.on(signal, onSignal);

    let result: StreamEvent | null = null;
    try {
        for await (const line of run.iterable()) {
            const event = parseJson(String(line)) as StreamEvent | null;
            if (event?.type === 'result') result = event;
            for (const step of stepsOf(event, projectPath)) onStep(step);
        }
        const { stderr, exitCode } = await run;
        if (!stopReason && (exitCode !== 0 || !result || result.is_error)) {
            throw failure(result, stderr, exitCode);
        }
    } finally {
        clearTimeout(timer);
        for (const signal of STOP_SIGNALS) process.off(signal, onSignal);
    }
    if (stopReason) throw new Error(stopReason);
}

// On Windows, claude can be a script that starts the real process, which kill() would leave.
async function stopProcess(run: { pid?: number; kill: () => boolean }): Promise<void> {
    if (process.platform === 'win32' && run.pid) {
        await execa('taskkill', ['/pid', String(run.pid), '/T', '/F'], { reject: false });
    }
    run.kill();
}

// --restricted also ignores the settings and hooks of the project, and keeps the file tools
// inside it. dontAsk refuses every tool that is not allowed here.
function optionsFor(access: Access): string[] {
    const tools = access === 'read' ? READ_TOOLS : EDIT_TOOLS;
    return [
        '-p',
        '--restricted',
        '--tools',
        tools.join(','),
        '--allowedTools',
        ...tools,
        '--strict-mcp-config',
        '--permission-mode',
        'dontAsk',
        '--no-session-persistence',
    ];
}

function requireClaudeCode(): string {
    const command = findClaudeCode();
    if (!command) throw new Error('Claude Code is not installed. Run flarenet connect.');
    return command;
}

function failure(reply: ClaudeCodeReply | null, stderr: string, exitCode?: number): Error {
    // Older versions do not know the options that limit the tools.
    if (/unknown option/i.test(stderr)) {
        return new Error('Claude Code is too old. Update it with: claude update');
    }
    const reason = reply?.result ?? (stderr.trim() || `exit code ${exitCode}`);
    return new Error(`Claude Code did not answer: ${reason}`);
}

function stepsOf(event: StreamEvent | null, projectPath: string): AgentStep[] {
    const blocks = event?.message?.content ?? [];
    return blocks.flatMap((block): AgentStep[] => {
        if (block.type === 'text' && block.text?.trim()) {
            return [{ type: 'message', content: block.text }];
        }
        if (block.type === 'tool_use') {
            const content = JSON.stringify(relativePaths(block.input ?? {}, projectPath));
            return [{ type: 'tool_call', content, toolName: block.name ?? 'tool' }];
        }
        if (block.type === 'tool_result') {
            const content = typeof block.content === 'string' ? block.content : '';
            return [{ type: 'tool_result', content, success: !block.is_error }];
        }
        return [];
    });
}

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text) as unknown;
    } catch {
        return null;
    }
}

// Shows a file of the project as src/main.ts instead of its full path.
function relativePaths(input: Record<string, unknown>, projectPath: string): object {
    const entries = Object.entries(input).map(([key, value]) => {
        if (typeof value !== 'string' || !path.isAbsolute(value)) return [key, value];
        return [key, path.relative(projectPath, value) || '.'];
    });
    return Object.fromEntries(entries);
}
