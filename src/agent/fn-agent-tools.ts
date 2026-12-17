import { execa } from 'execa';
import fs from 'fs-extra';
import path from 'node:path';
import type { ToolCall, ToolDefinition, ToolResult } from '../types/fn-type-provider.js';
import { errorMessage } from '../utils/fn-util-error.js';
import { FLARENET_FILE } from '../utils/fn-util-flarenet-file.js';

const COMMAND_TIMEOUT_MS = 90_000;
const RETRY_DELAY_MS = 1_000;
const MAX_FILE_CHARS = 50_000;
const HIDDEN_ENTRIES = ['node_modules', '.git', 'dist'];

// "node -e" is left out because it runs code that can write outside the project.
const ALLOWED_COMMANDS = [
    /^npm\s+install(\s|$)/,
    /^npm\s+i(\s|$)/,
    /^npm\s+ci(\s|$)/,
    /^npm\s+run\s+[\w:.-]+$/,
    /^node\s+[\w./\\-]+\.(?:js|mjs|cjs)(\s|$)/,
    /^npx\s+tsc(\s|$)/,
    /^npx\s+eslint(\s|$)/,
    /^npx\s+prettier(\s|$)/,
    /^yarn\s+install(\s|$)/,
    /^yarn(\s|$)/,
    /^pnpm\s+install(\s|$)/,
    /^pnpm\s+i(\s|$)/,
];

export const TOOL_DEFINITIONS: readonly ToolDefinition[] = [
    {
        name: 'read_file',
        description: 'Read the contents of a file in the project',
        input_schema: {
            type: 'object',
            properties: {
                path: { type: 'string', description: 'File path relative to project root' },
            },
            required: ['path'],
        },
    },
    {
        name: 'write_file',
        description: 'Write or overwrite a file in the project',
        input_schema: {
            type: 'object',
            properties: {
                path: { type: 'string', description: 'File path relative to project root' },
                content: { type: 'string', description: 'Full file content to write' },
            },
            required: ['path', 'content'],
        },
    },
    {
        name: 'list_files',
        description: 'List files in a directory',
        input_schema: {
            type: 'object',
            properties: {
                directory: {
                    type: 'string',
                    description: 'Directory path relative to project root (defaults to root)',
                },
            },
            required: [],
        },
    },
    {
        name: 'run_command',
        description:
            'Run a command in the project root. Allowed: npm install, npm run <script>, ' +
            'node <file.js>, npx tsc, npx eslint, npx prettier, yarn install, pnpm install',
        input_schema: {
            type: 'object',
            properties: {
                command: {
                    type: 'string',
                    description: 'Command to run. Must be one of the allowed forms.',
                },
            },
            required: ['command'],
        },
    },
];

/** Runs one tool call of the agent inside the project. */
export async function executeTool(call: ToolCall, projectRoot: string): Promise<ToolResult> {
    const { input } = call;

    try {
        switch (call.name) {
            case 'read_file':
                return await readFile(projectRoot, input.path);
            case 'write_file':
                return await writeFile(projectRoot, input.path, input.content);
            case 'list_files':
                return await listDirectory(projectRoot, input.directory ?? '.');
            case 'run_command':
                return await runCommand(projectRoot, input.command.trim());
            default:
                return { success: false, output: `Unknown tool: ${call.name}` };
        }
    } catch (error) {
        return { success: false, output: errorMessage(error) };
    }
}

async function readFile(projectRoot: string, filePath: string): Promise<ToolResult> {
    const content = await fs.readFile(resolveInside(projectRoot, filePath), 'utf-8');
    if (content.length <= MAX_FILE_CHARS) return { success: true, output: content };

    const notice = `[truncated: showing ${MAX_FILE_CHARS} of ${content.length} chars]`;
    return { success: true, output: `${content.slice(0, MAX_FILE_CHARS)}\n\n${notice}` };
}

async function writeFile(
    projectRoot: string,
    filePath: string,
    content: string | undefined,
): Promise<ToolResult> {
    if (content === undefined) {
        return { success: false, output: 'write_file: content is required' };
    }
    const target = path.relative(path.resolve(projectRoot), resolveInside(projectRoot, filePath));
    if (target.toLowerCase() === FLARENET_FILE) {
        return { success: false, output: `${FLARENET_FILE} is written by the CLI after the scan` };
    }

    await fs.outputFile(resolveInside(projectRoot, filePath), content, 'utf-8');
    return { success: true, output: `Written: ${filePath}` };
}

async function listDirectory(projectRoot: string, directory: string): Promise<ToolResult> {
    const entries = await fs.readdir(resolveInside(projectRoot, directory), {
        withFileTypes: true,
    });
    const output = entries
        .filter((entry) => !HIDDEN_ENTRIES.includes(entry.name))
        .map((entry) => `${entry.isDirectory() ? 'd' : 'f'} ${entry.name}`)
        .join('\n');

    return { success: true, output: output || '(empty directory)' };
}

async function runCommand(projectRoot: string, command: string): Promise<ToolResult> {
    if (!ALLOWED_COMMANDS.some((re) => re.test(command))) {
        return {
            success: false,
            output:
                `Command not allowed: "${command}"\n` +
                'Allowed: npm install, npm run <script>, node <file>, ' +
                'npx tsc/eslint/prettier, yarn install, pnpm install',
        };
    }

    const result = await runOnce(projectRoot, command);
    if (result.success) return result;

    // The first failure may be a temporary registry error.
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    return runOnce(projectRoot, command);
}

async function runOnce(projectRoot: string, command: string): Promise<ToolResult> {
    const [binary, ...args] = command.split(/\s+/);
    const { exitCode, stdout, stderr } = await execa(binary, args, {
        cwd: projectRoot,
        timeout: COMMAND_TIMEOUT_MS,
        reject: false,
    });
    const output = [stdout, stderr].filter(Boolean).join('\n');

    return { success: exitCode === 0, output: output || '(no output)' };
}

function resolveInside(projectRoot: string, filePath: string): string {
    const root = path.resolve(projectRoot);
    const resolved = path.resolve(root, filePath);

    // The separator stops "/tmp/app-evil" from matching the root "/tmp/app".
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
        throw new Error(`Path traversal blocked: ${filePath}`);
    }
    return resolved;
}
