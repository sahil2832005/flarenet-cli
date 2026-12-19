const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const WRAPPERS = ['cross-env', 'cross-env-shell', 'env', 'dotenv', 'dotenvx', 'npx', 'exec'];
const SCRIPT_RUNNERS = ['npm', 'yarn', 'pnpm'];
const FLAGS_WITH_VALUE = ['-r', '--require', '--import', '--loader', '--experimental-loader'];
const TYPESCRIPT_RUNNERS = /^(ts-node|tsx|ts-node-dev|@swc-node|esbuild-register|@babel)/;
// Longer than any command line that Windows accepts.
const MAX_SCRIPT_CHARS = 10_000;
const MAX_FOLLOWED_SCRIPTS = 20;

export interface CommandStep {
    binary: string;
    args: string[];
}

/** Splits a script into the programs it runs. Follows calls to other scripts. */
export function parseScript(
    script: string,
    scripts: Record<string, string> = {},
    followed = new Set<string>(),
): CommandStep[] {
    const parts = script.slice(0, MAX_SCRIPT_CHARS).split(/&&|\|\||;/);
    return parts.flatMap((part) => {
        const step = parseStep(part);
        if (!step) return [];

        // Each script is followed once, because scripts can call each other without end.
        const name = calledScript(step, scripts);
        if (!name || followed.has(name) || followed.size >= MAX_FOLLOWED_SCRIPTS) return [step];
        followed.add(name);
        return parseScript(scripts[name], scripts, followed);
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

// Returns the name of the script that a step such as npm run build calls.
function calledScript(step: CommandStep, scripts: Record<string, string>): string | undefined {
    if (!SCRIPT_RUNNERS.includes(step.binary)) return undefined;
    const [first, second] = step.args;
    const name = first === 'run' ? second : first;
    // A name such as constructor is on every object.
    return name && Object.hasOwn(scripts, name) && scripts[name] ? name : undefined;
}
