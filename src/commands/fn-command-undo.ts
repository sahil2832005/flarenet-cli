import * as p from '@clack/prompts';
import { Command } from 'commander';
import path from 'node:path';
import pc from 'picocolors';
import { countOf } from '../ui/fn-ui-agent-display.js';
import { showBanner } from '../ui/fn-ui-banner.js';
import { isInteractive } from '../utils/fn-util-terminal.js';
import { plainText } from '../utils/fn-util-text.js';
import { applyUndo, findEditedSince, readUndo, type UndoRecord } from '../utils/fn-util-undo.js';

interface UndoOptions {
    yes?: boolean;
}

const KIND_LABELS = { changed: 'restore', created: 'delete', deleted: 'bring back' };

export const undoCommand = new Command('undo')
    .description('Put back the files that the last normalize run changed')
    .argument('[path]', 'Path to your project', '.')
    .option('-y, --yes', 'Undo without asking, also over files you changed after the run')
    .action(runUndo);

async function runUndo(projectPath: string, options: UndoOptions): Promise<void> {
    showBanner();
    const record = await readUndo(path.resolve(projectPath));
    if (!record) {
        p.outro(pc.dim('Nothing to undo. No normalize run changed files here.'));
        return;
    }
    showRecord(record);

    const edited = await findEditedSince(record);
    if (edited.length > 0) {
        p.log.warn(`Changed after the run: ${listOf(edited)}. Undo overwrites those changes.`);
    }
    if (!(await confirmUndo(options, edited.length > 0))) return;

    const missing = await applyUndo(record);
    if (missing.length > 0) {
        // Large files and files with secrets are not copied. A link can lead to other files.
        p.log.warn(`Not put back, no copy or behind a link: ${listOf(missing)}.`);
    }
    const restored = record.files.length - missing.length;
    p.outro(pc.green(`Put back ${countOf(restored, 'file')}.`));
}

function listOf(files: string[]): string {
    return plainText(files.join(', '));
}

function showRecord({ files, savedAt, interrupted }: UndoRecord): void {
    if (interrupted) {
        p.log.warn('The run was stopped before its end, so the list can have your own changes.');
    }
    const date = new Date(savedAt).toLocaleString();
    p.log.message(`The normalize run of ${date} changed ${countOf(files.length, 'file')}:`);
    for (const { file, kind, kept } of files) {
        const label = kept ? KIND_LABELS[kind] : 'no copy';
        console.log(`  ${pc.dim(label.padEnd(11))}${plainText(file)}`);
    }
}

async function confirmUndo({ yes }: UndoOptions, overwrites: boolean): Promise<boolean> {
    if (yes) return true;
    if (!isInteractive()) {
        p.outro(pc.yellow('Run the command in a terminal, or with --yes, to undo.'));
        process.exitCode = 1;
        return false;
    }
    const message = overwrites ? 'Undo, and lose the changes made after the run?' : 'Undo?';
    const confirmed = await p.confirm({ message });
    if (confirmed === true) return true;
    p.outro(pc.dim('Cancelled. No file was changed.'));
    return false;
}
