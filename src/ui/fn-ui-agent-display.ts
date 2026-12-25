import * as p from '@clack/prompts';
import type { AgentStep } from '../types/fn-type-agent.js';
import { riskLabel, type RiskFinding } from '../utils/fn-util-edit-risk.js';
import type { GitGuardFinding } from '../utils/fn-util-git-guard.js';
import type { EnvUpdate } from '../utils/fn-util-env-files.js';
import type { FileChange } from '../utils/fn-util-snapshot.js';
import { pc, terminalWidth } from '../utils/fn-util-terminal.js';
import { plainText } from '../utils/fn-util-text.js';
import { countOf, printHeading, printRow, wrap } from './fn-ui-layout.js';

const MAX_MESSAGE_LINES = 20;
const MAX_MESSAGE_CHARS = 400;
const MAX_TARGET_CHARS = 200;
const TOOL_LABELS = new Map([
    ['Glob', 'find'],
    ['Grep', 'search'],
]);
const TOOL_TARGETS = ['file_path', 'pattern', 'path'];
const LABEL_WIDTH = 11;
const MIGRATION = /(^|\/)migrations?\/.+\.(sql|[cm]?[jt]s)$/;
// A change above these is worth reading in full before a commit.
const MANY_FILES = 20;
const MANY_LINES = 500;

/** Prints what Claude Code works on, such as "fixing 2 issues". */
export function displayWork(work: string): void {
    printHeading(`Claude Code is ${work}`);
}

/** Prints the files that Claude Code changed, and the protected files that the CLI put back. */
export function displayChanges(changes: FileChange[], reverted: string[]): void {
    printHeading(`Claude Code changed ${countOf(changes.length, 'file')}`);
    const width = Math.max(0, ...changes.map(({ file }) => file.length));
    for (const change of changes) {
        const label = pc.dim(change.kind.padEnd(LABEL_WIDTH));
        console.log(
            `  ${label}${plainText(change.file).padEnd(width)}  ${pc.dim(linesOf(change))}`,
        );
    }
    for (const file of reverted) {
        console.log(
            `  ${pc.red('put back'.padEnd(LABEL_WIDTH))}${plainText(file)}  ${pc.dim('protected')}`,
        );
    }

    const lines = changes.reduce((sum, { added, removed }) => sum + added + removed, 0);
    if (changes.length > MANY_FILES || lines > MANY_LINES) {
        p.log.warn('This is a large change. Read it with git diff before you commit.');
    }
    const migrationsOf = (isNew: boolean) =>
        changes
            .filter(({ file, kind }) => (kind === 'created') === isNew && MIGRATION.test(file))
            .map(({ file }) => plainText(file))
            .join(', ');
    const created = migrationsOf(true);
    const edited = migrationsOf(false);
    if (created) {
        p.log.warn(`Claude Code wrote the database tables from your code: ${created}.`);
        p.log.message('Compare them with your real tables before you push.');
    }
    if (edited) {
        p.log.warn(`Claude Code changed migrations that exist: ${edited}.`);
        p.log.message('A database that already ran them can refuse the next migration.');
    }
}

/** Warns about risky code that the run added, such as a network call or a program run. */
export function displayEditRisks(risks: RiskFinding[]): void {
    if (risks.length === 0) return;
    p.log.warn(
        'The fix added code that could be unsafe. Read it before you run or deploy the app:',
    );
    for (const { file, line, kind, snippet } of risks) {
        console.log(`  ${pc.red('! ' + riskLabel(kind))}  ${plainText(`${file}:${line}`)}`);
        if (snippet) console.log(`    ${pc.dim(plainText(snippet))}`);
    }
}

/** Warns when the run changed git control files, such as a hook, which the CLI put back. */
export function displayGitGuard(reverts: GitGuardFinding[]): void {
    if (reverts.length === 0) return;
    p.log.warn('The fix changed git control files. The CLI put them back:');
    for (const { file, change } of reverts) {
        console.log(
            `  ${pc.red('put back'.padEnd(LABEL_WIDTH))}${plainText(file)}  ${pc.dim(change)}`,
        );
    }
}

/** Names what an install would download or run because of the changes of Claude Code. */
export function displayInstallRisks(risks: { newPackages: string[]; installScripts: string[] }) {
    const packages = plainText(risks.newPackages.join(', '));
    const scripts = plainText(risks.installScripts.join(', '));
    if (packages) p.log.warn(`New packages: ${packages}. Check the names before you install them.`);
    if (scripts) p.log.warn(`An install now also runs: ${scripts}. Read it in package.json first.`);
}

/** Names the .env and CI files that still set the variables from before a fix. */
export function displayEnvUpdate({ files, added, removed }: EnvUpdate): void {
    const parts = [
        added.length > 0 ? `now reads ${added.join(', ')}` : '',
        removed.length > 0 ? `no longer reads ${removed.join(', ')}` : '',
    ].filter(Boolean);
    p.log.warn(`Your code ${parts.join(' and ')}.`);
    p.log.message(
        `The CLI does not change these files. Update them: ${plainText(files.join(', '))}.`,
    );
}

function linesOf({ kind, added, removed }: FileChange): string {
    if (kind === 'created') return `+${added}`;
    if (kind === 'deleted') return `-${removed}`;
    return added || removed ? `+${added} -${removed}` : '';
}

/** Prints one step of the agent. A step that worked needs no second line. */
export function displayStep({ type, content, toolName = 'tool', success }: AgentStep): void {
    if (type === 'message') {
        displayMessage(content);
    } else if (type === 'tool_call') {
        const label = TOOL_LABELS.get(toolName) ?? toolName.toLowerCase();
        printRow(pc.cyan, plainText(label), targetOf(content));
    } else if (!success) {
        const [firstLine] = content.split('\n');
        printRow(pc.red, 'failed', pc.dim(plainText(firstLine).slice(0, MAX_TARGET_CHARS)));
    }
}

function displayMessage(message: string): void {
    const lines = message.split('\n').filter((line) => line.trim());
    for (const line of lines.slice(0, MAX_MESSAGE_LINES)) {
        const text = plainText(line.replaceAll('**', '')).slice(0, MAX_MESSAGE_CHARS);
        for (const part of wrap(text, terminalWidth() - 2)) console.log(`  ${part}`);
    }
}

function targetOf(json: string): string {
    const input = JSON.parse(json) as Record<string, unknown>;
    const target = TOOL_TARGETS.map((name) => input[name]).find(
        (value) => typeof value === 'string',
    );
    return plainText(String(target ?? '')).slice(0, MAX_TARGET_CHARS);
}
