import { createHash } from 'node:crypto';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { leavesProject } from './fn-util-safe-file.js';
import { isSecretFile } from './fn-util-secret-files.js';
import { findChanges, hashFile, type FileChange, type Snapshot } from './fn-util-snapshot.js';

const RECORD_FILE = 'undo.json';
const COPIES_DIR = 'files';

interface UndoFile {
    file: string;
    kind: FileChange['kind'];
    /** Hash right after the run, or null when the run deleted the file. */
    after: string | null;
    /** False when there is no copy, because the file is too large or holds secrets. */
    kept: boolean;
}

/** What the last run changed, kept outside the project so that the repository stays clean. */
export interface UndoRecord {
    projectPath: string;
    savedAt: string;
    /** True when the run was stopped before it could save what it changed. */
    interrupted: boolean;
    files: UndoFile[];
}

// Written before the first change, so that undo works when the process is killed.
interface StartedRecord extends Omit<UndoRecord, 'files'> {
    hashes: Record<string, string>;
}

/** Keeps a copy of every file before a change. Files with secrets stay in the project only. */
export async function startUndo(snapshot: Snapshot, home = os.homedir()): Promise<void> {
    const { projectPath, takenAt } = snapshot;
    const dir = recordDir(projectPath, home);
    const earlier = await readRecord(dir);
    // Comes back when this run changes nothing.
    if (earlier && earlier.savedAt !== takenAt) {
        await fs.move(dir, previousDir(dir), { overwrite: true });
    }
    await fs.remove(dir);
    await fs.ensureDir(dir, { mode: 0o700 });

    const hashes = Object.fromEntries([...snapshot.files].map(([file, { hash }]) => [file, hash]));
    for (const [file, { content, isSecret }] of snapshot.files) {
        if (content && !isSecret) await fs.outputFile(copyOf(dir, file), content);
    }
    const record: StartedRecord = { projectPath, savedAt: takenAt, interrupted: true, hashes };
    await fs.outputJson(path.join(dir, RECORD_FILE), record);
}

/** Saves what changed since the snapshot, and removes the copies that undo does not need. */
export async function saveUndo(snapshot: Snapshot, home = os.homedir()): Promise<void> {
    const { projectPath, takenAt } = snapshot;
    const dir = recordDir(projectPath, home);
    // An earlier step of the run can have removed a copy that is needed now.
    for (const { file } of await findChanges(snapshot)) {
        const before = snapshot.files.get(file);
        if (!before?.content || before.isSecret) continue;
        await fs.outputFile(copyOf(dir, file), before.content);
    }
    const files = await listUndoFiles(snapshot, dir, false);
    if (files.length === 0) {
        await restorePrevious(dir);
        return;
    }
    const record: UndoRecord = { projectPath, savedAt: takenAt, interrupted: false, files };
    await fs.outputJson(path.join(dir, RECORD_FILE), record, { spaces: 4 });

    const needed = new Set(files.map(({ file }) => file));
    for (const file of snapshot.files.keys()) {
        if (!needed.has(file)) await fs.remove(copyOf(dir, file));
    }
    await fs.remove(previousDir(dir));
}

/** Reads the record of the last run, or null when there is nothing to undo. */
export async function readUndo(
    projectPath: string,
    home = os.homedir(),
): Promise<UndoRecord | null> {
    const dir = recordDir(projectPath, home);
    const record = await readRecord(dir);
    if (!record) return null;
    if ('files' in record) return record;

    // The run was killed, so the files are compared with the hashes from its start.
    const { hashes, ...started } = record;
    const entries = Object.entries(hashes);
    const snapshot: Snapshot = {
        projectPath: record.projectPath,
        takenAt: record.savedAt,
        files: new Map(
            entries.map(([file, hash]) => [
                file,
                { hash, content: null, isSecret: isSecretFile(file) },
            ]),
        ),
    };
    const files = await listUndoFiles(snapshot, dir, true);
    if (files.length > 0) return { ...started, files };
    await restorePrevious(dir);
    return readUndo(projectPath, home);
}

/** Lists the files that were changed again after the run, which undo would overwrite. */
export async function findEditedSince(record: UndoRecord): Promise<string[]> {
    const edited: string[] = [];
    for (const { file, after } of record.files) {
        if (leavesProject(record.projectPath, file)) continue;
        if ((await hashFile(path.join(record.projectPath, file))) !== after) edited.push(file);
    }
    return edited;
}

/** Puts every file back. Returns the files that it could not, and keeps their copies. */
export async function applyUndo(record: UndoRecord, home = os.homedir()): Promise<string[]> {
    const dir = recordDir(record.projectPath, home);
    const missing: UndoFile[] = [];
    for (const item of record.files) {
        const { file, kind, kept } = item;
        if (!kept || leavesProject(record.projectPath, file)) {
            missing.push(item);
            continue;
        }
        const fullPath = path.join(record.projectPath, file);
        if (kind === 'created') await fs.remove(fullPath);
        else await fs.copy(copyOf(dir, file), fullPath, { overwrite: true });
    }
    const left = missing.filter(({ kept }) => kept);
    if (left.length === 0) await fs.remove(dir);
    else await fs.outputJson(path.join(dir, RECORD_FILE), { ...record, files: left });
    return missing.map(({ file }) => file);
}

async function listUndoFiles(
    snapshot: Snapshot,
    dir: string,
    interrupted: boolean,
): Promise<UndoFile[]> {
    const files: UndoFile[] = [];
    for (const { file, kind, hash } of await findChanges(snapshot)) {
        // The CLI puts these back after Claude Code, so a change here comes from the user. A run
        // that was killed could not do that, so undo then names the file.
        const isSecret = snapshot.files.get(file)?.isSecret ?? isSecretFile(file);
        if (isSecret && !interrupted) continue;
        const kept = kind === 'created' || (await fs.pathExists(copyOf(dir, file)));
        files.push({ file, kind, after: hash, kept });
    }
    return files;
}

async function restorePrevious(dir: string): Promise<void> {
    await fs.remove(dir);
    if (await fs.pathExists(previousDir(dir))) await fs.move(previousDir(dir), dir);
}

async function readRecord(dir: string): Promise<UndoRecord | StartedRecord | null> {
    try {
        const record = (await fs.readJson(path.join(dir, RECORD_FILE))) as
            UndoRecord | StartedRecord;
        return 'files' in record || 'hashes' in record ? record : null;
    } catch {
        return null;
    }
}

function copyOf(dir: string, file: string): string {
    return path.join(dir, COPIES_DIR, file);
}

function previousDir(dir: string): string {
    return `${dir}.previous`;
}

function recordDir(projectPath: string, home: string): string {
    const resolved = path.resolve(projectPath);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    const id = createHash('sha256').update(key).digest('hex').slice(0, 16);
    return path.join(home, '.flarenet', 'undo', id);
}
