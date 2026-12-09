import path from 'node:path';
import fs from 'fs-extra';
import { execa } from 'execa';

const COMMAND_TIMEOUT_MS = 90_000;
const READ_FILE_MAX_CHARS = 50_000;

// Strict whitelist — only these command shapes are allowed.
// Note: "node -e" is intentionally excluded — it would let the AI execute
// arbitrary code (e.g. writing files outside the project root via require('fs')).
const ALLOWED_COMMANDS: RegExp[] = [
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

export interface ToolCall {
  name: string;
  input: Record<string, string>;
}

export interface ToolResult {
  success: boolean;
  output: string;
}

export async function executeTool(tool: ToolCall, projectRoot: string): Promise<ToolResult> {
  try {
    switch (tool.name) {
      case 'read_file': {
        const safe = resolveSafe(projectRoot, tool.input.path);
        const content = await fs.readFile(safe, 'utf-8');
        if (content.length > READ_FILE_MAX_CHARS) {
          return {
            success: true,
            output: content.slice(0, READ_FILE_MAX_CHARS) +
              `\n\n[truncated — file is ${content.length} chars, showing first ${READ_FILE_MAX_CHARS}]`,
          };
        }
        return { success: true, output: content };
      }

      case 'write_file': {
        const content = tool.input.content;
        if (content === undefined) {
          return { success: false, output: 'write_file: content is required' };
        }
        const safe = resolveSafe(projectRoot, tool.input.path);
        await fs.ensureDir(path.dirname(safe));
        await fs.writeFile(safe, content, 'utf-8');
        return { success: true, output: `Written: ${tool.input.path}` };
      }

      case 'list_files': {
        const dir = tool.input.directory ?? '.';
        const safe = resolveSafe(projectRoot, dir);
        const entries = await fs.readdir(safe, { withFileTypes: true });
        const output = entries
          .filter(e => !['node_modules', '.git', 'dist', '.flarenet'].includes(e.name))
          .map(e => `${e.isDirectory() ? 'd' : 'f'} ${e.name}`)
          .join('\n');
        return { success: true, output: output || '(empty directory)' };
      }

      case 'run_command': {
        return runCommandSafe(tool.input.command.trim(), projectRoot);
      }

      default:
        return { success: false, output: `Unknown tool: ${tool.name}` };
    }
  } catch (err) {
    return { success: false, output: err instanceof Error ? err.message : String(err) };
  }
}

async function runCommandSafe(cmd: string, projectRoot: string): Promise<ToolResult> {
  if (!ALLOWED_COMMANDS.some(re => re.test(cmd))) {
    return {
      success: false,
      output: `Command not allowed: "${cmd}"\nAllowed: npm install, npm run <script>, node <file>, npx tsc/eslint/prettier, yarn install, pnpm install`,
    };
  }

  const [bin, ...args] = cmd.split(/\s+/);

  // First attempt
  const result = await execa(bin!, args, {
    cwd: projectRoot,
    timeout: COMMAND_TIMEOUT_MS,
    reject: false,
  });

  const output = [result.stdout, result.stderr].filter(Boolean).join('\n');

  // Retry once on failure (transient npm registry issues, etc.)
  if (result.exitCode !== 0) {
    await new Promise(r => setTimeout(r, 1000));
    const retry = await execa(bin!, args, {
      cwd: projectRoot,
      timeout: COMMAND_TIMEOUT_MS,
      reject: false,
    });
    const retryOutput = [retry.stdout, retry.stderr].filter(Boolean).join('\n');
    return { success: retry.exitCode === 0, output: retryOutput || '(no output)' };
  }

  return { success: true, output: output || '(no output)' };
}

function resolveSafe(root: string, filePath: string): string {
  const resolved = path.resolve(root, filePath);
  const rootResolved = path.resolve(root);
  // Use separator suffix so "/tmp/myapp-evil" doesn't pass check for root "/tmp/myapp"
  if (resolved !== rootResolved && !resolved.startsWith(rootResolved + path.sep)) {
    throw new Error(`Path traversal blocked: ${filePath}`);
  }
  return resolved;
}

export const TOOL_DEFINITIONS = [
  {
    name: 'read_file',
    description: 'Read the contents of a file in the project',
    input_schema: {
      type: 'object' as const,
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
      type: 'object' as const,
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
      type: 'object' as const,
      properties: {
        directory: { type: 'string', description: 'Directory path relative to project root (defaults to root)' },
      },
      required: [],
    },
  },
  {
    name: 'run_command',
    description: 'Run a command in the project root. Allowed: npm install, npm run <script>, node <file.js>, npx tsc, npx eslint, npx prettier, yarn install, pnpm install',
    input_schema: {
      type: 'object' as const,
      properties: {
        command: { type: 'string', description: 'Command to run. Must be one of the allowed forms.' },
      },
      required: ['command'],
    },
  },
] as const;
