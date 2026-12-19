import { createHash } from 'node:crypto';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { isBehindLink } from './fn-util-safe-file.js';
import {
    findChanges,
    hashFile,
    isSecretFile,
    type FileChange,
    type Snapshot,
} from './fn-util-snapshot.js';

const RECORD_FILE = 'undo.json';
const COPIES_DIR = 'files';

/** One file that undo puts back. */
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
    /** Start of the run. */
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
    for (const [file, { content }] of snapshot.files) {
        if (content && !isSecretFile(file)) await fs.outputFile(copyOf(dir, file), content);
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
        const content = snapshot.files.get(file)?.content;
        if (content && !isSecretFile(file)) await fs.outputFile(copyOf(dir, file), content);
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
        files: new Map(entries.map(([file, hash]) => [file, { hash, content: null }])),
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
        const fullPath = insideProject(record.projectPath, file);
        if (fullPath && (await hashFile(fullPath)) !== after) edited.push(file);
    }
    return edited;
}

/** Puts every file back as it was before the run. Returns the files it could not put back. */
export async function applyUndo(record: UndoRecord, home = os.homedir()): Promise<string[]> {
    const dir = recordDir(record.projectPath, home);
    const missing: string[] = [];
    for (const { file, kind, kept } of record.files) {
        const fullPath = insideProject(record.projectPath, file);
        if (!fullPath || !kept) {
            missing.push(file);
            continue;
        }
        if (kind === 'created') await fs.remove(fullPath);
        else await fs.copy(copyOf(dir, file), fullPath, { overwrite: true });
    }
    await fs.remove(dir);
    return missing;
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
        if (isSecretFile(file) && !interrupted) continue;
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

// One folder for each project, named by its path.
function recordDir(projectPath: string, home: string): string {
    const resolved = path.resolve(projectPath);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    const id = createHash('sha256').update(key).digest('hex').slice(0, 16);
    return path.join(home, '.flarenet', 'undo', id);
}

// The record is a file on disk, so a path in it must not leave the project. After the run, a
// folder of the project can have become a link to another place.
function insideProject(projectPath: string, file: string): string | null {
    const fullPath = path.resolve(projectPath, file);
    const isInside = fullPath.startsWith(path.resolve(projectPath) + path.sep);
    return isInside && !isBehindLink(projectPath, file) ? fullPath : null;
}
