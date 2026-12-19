import * as p from '@clack/prompts';
import pc from 'picocolors';
import type { AgentStep } from '../types/fn-type-agent.js';
import type { EnvUpdate } from '../utils/fn-util-env-files.js';
import type { FileChange } from '../utils/fn-util-snapshot.js';
import { plainText } from '../utils/fn-util-text.js';

const MAX_MESSAGE_LINES = 2;
const MAX_MESSAGE_WIDTH = 100;
const MAX_RESULT_WIDTH = 80;
const MAX_INPUT_WIDTH = 60;
const LABEL_WIDTH = 11;
const MIGRATION = /(^|\/)migrations?\/.+\.(sql|[cm]?[jt]s)$/;
// A change above these is worth reading in full before a commit.
const MANY_FILES = 20;
const MANY_LINES = 500;

/** Prints what Claude Code works on, such as "fixing 2 issues". */
export function displayWork(work: string): void {
    console.log(`\n${pc.bold('Claude Code')}: ${work}\n`);
}

/** Gives a count with its noun, such as "1 issue" or "2 issues". */
export function countOf(count: number, noun: string): string {
    return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** Prints the files that Claude Code changed, and the protected files that the CLI put back. */
export function displayChanges(changes: FileChange[], reverted: string[]): void {
    console.log(`\n${pc.bold(`Claude Code changed ${countOf(changes.length, 'file')}`)}`);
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
    const migrations = changes.filter(
        ({ file, kind }) => kind === 'created' && MIGRATION.test(file),
    );
    if (migrations.length > 0) {
        const files = migrations.map(({ file }) => plainText(file)).join(', ');
        p.log.warn(`Claude Code wrote the database tables from your code: ${files}.`);
        p.log.message('Compare them with your real tables before you push.');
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

// The size of a change in lines, such as "+3 -1". Empty when it is not known.
function linesOf({ kind, added, removed }: FileChange): string {
    if (kind === 'created') return `+${added}`;
    if (kind === 'deleted') return `-${removed}`;
    return added || removed ? `+${added} -${removed}` : '';
}

/** Prints one step of the agent. */
export function displayStep(step: AgentStep): void {
    switch (step.type) {
        case 'tool_call':
            console.log(
                `  ${pc.cyan(plainText(step.toolName ?? 'tool'))} ${previewInput(step.content)}`,
            );
            return;
        case 'tool_result':
            displayToolResult(step);
            return;
        case 'message':
            displayMessage(step.content);
    }
}

function displayToolResult(step: AgentStep): void {
    const status = step.success ? pc.green('ok') : pc.red('failed');
    const [firstLine] = step.content.split('\n');
    console.log(`    ${status} ${pc.dim(plainText(firstLine).slice(0, MAX_RESULT_WIDTH))}`);
}

function displayMessage(message: string): void {
    const lines = message.split('\n').filter((line) => line.trim());
    for (const line of lines.slice(0, MAX_MESSAGE_LINES)) {
        if (line.length < MAX_MESSAGE_WIDTH) console.log(`  ${pc.dim(plainText(line))}`);
    }
}

function previewInput(json: string): string {
    const [first] = Object.values(JSON.parse(json) as Record<string, unknown>);
    return plainText(typeof first === 'string' ? first : json).slice(0, MAX_INPUT_WIDTH);
}
