import fs from 'fs-extra';
import path from 'node:path';

const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const WRAPPERS = ['cross-env', 'cross-env-shell', 'env', 'dotenv', 'dotenvx', 'npx', 'exec'];
const SCRIPT_RUNNERS = ['npm', 'yarn', 'pnpm'];
const FLAGS_WITH_VALUE = ['-r', '--require', '--import', '--loader', '--experimental-loader'];
const TYPESCRIPT_RUNNERS = /^(ts-node|tsx|ts-node-dev|@swc-node|esbuild-register|@babel)/;
const MAX_DEPTH = 5;

export interface CommandStep {
    binary: string;
    args: string[];
}

/** Splits a script into the programs it runs. Follows calls to other scripts. */
export function parseScript(
    script: string,
    scripts: Record<string, string> = {},
    depth = 0,
): CommandStep[] {
    return script.split(/&&|\|\||;/).flatMap((part) => {
        const step = parseStep(part);
        if (!step) return [];

        const target = depth < MAX_DEPTH ? calledScript(step, scripts) : undefined;
        return target ? parseScript(target, scripts, depth + 1) : [step];
    });
}

/** Returns the file that a node command runs, without a leading "./". */
export function nodeEntryFile(step: CommandStep | undefined): string | null {
    if (step?.binary !== 'node') return null;
    for (let index = 0; index < step.args.length; index++) {
        const arg = step.args[index];
        if (FLAGS_WITH_VALUE.includes(arg)) index++;
        else if (!arg.startsWith('-')) return arg.replace(/^\.\//, '');
    }
    return null;
}

/** Returns true when a command runs plain node, without a TypeScript loader. */
export function isPlainNode(step: CommandStep): boolean {
    return (
        nodeEntryFile(step) !== null &&
        !nodeEntryFile(step)?.endsWith('.ts') &&
        !step.args.some((arg) => TYPESCRIPT_RUNNERS.test(arg.replace(/^--\w+=/, '')))
    );
}

/** Returns a command as text. */
export function formatStep(step: CommandStep): string {
    return [step.binary, ...step.args].join(' ');
}

function parseStep(text: string): CommandStep | null {
    const words = text.trim().split(/\s+/).filter(Boolean);

    while (words.length > 1 && (ENV_ASSIGNMENT.test(words[0]) || WRAPPERS.includes(words[0]))) {
        const wrapper = words.shift();
        if (wrapper?.startsWith('dotenv')) removeDotenvArgs(words);
    }

    const [binary, ...args] = words;
    return binary ? { binary, args } : null;
}

// Covers: dotenv -e .env -- node index.js
function removeDotenvArgs(words: string[]): void {
    const separator = words.indexOf('--');
    if (separator !== -1) words.splice(0, separator + 1);
}

function calledScript(step: CommandStep, scripts: Record<string, string>): string | undefined {
    if (!SCRIPT_RUNNERS.includes(step.binary)) return undefined;
    const [first, second] = step.args;
    return scripts[first === 'run' ? second : first];
}

/** Tells whether a command is installed, by looking for it in the folders of PATH. */
export function hasCommand(name: string): boolean {
    const extensions =
        process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD').split(';') : [''];
    return (process.env.PATH ?? '')
        .split(path.delimiter)
        .some(
            (folder) =>
                folder && extensions.some((ext) => fs.existsSync(path.join(folder, name + ext))),
        );
}
