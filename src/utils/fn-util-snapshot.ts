import { createHash } from 'node:crypto';
import fs from 'fs-extra';
import { glob } from 'glob';
import path from 'node:path';
import { runGit } from './fn-util-git.js';
import { isFileInProject } from './fn-util-safe-file.js';

// Usually the output of a tool, which can change during a run. Files in git are included.
const OUTPUT_DIRS = ['vendor', 'dist', 'build', 'out', 'coverage'];
const TOOL_DIRS = ['**/node_modules/**', '**/.git/**', '**/.next/**', '**/.nx/**'];
const SKIPPED = [...TOOL_DIRS, ...OUTPUT_DIRS.map((dir) => `${dir}/**`)];
/** Folders where a change would stay hidden. The slash means the folder in the project root. */
export const HIDDEN_DIRS = [...TOOL_DIRS, ...OUTPUT_DIRS.map((dir) => `/${dir}/**`)];
const MAX_KEPT_FILE = 1024 * 1024;
const MAX_KEPT_TOTAL = 64 * 1024 * 1024;
// Larger files are not read: their size and time stand for the content.
const MAX_HASHED_FILE = 64 * 1024 * 1024;

const SECRET_FILE = new RegExp(
    '(^|/)(\\.env(?!\\.(example|sample|template)$)[^/]*|' +
        '\\.(npmrc|yarnrc\\.yml|netrc|pgpass|pypirc|htpasswd|git-credentials|dev\\.vars)|' +
        'id_(rsa|dsa|ecdsa|ed25519)|credentials|kubeconfig|local\\.settings\\.json|' +
        '[^/]*(service[-_]?account|adminsdk|credentials|client_secret)[^/]*\\.json|' +
        'secrets\\.(json|ya?ml|toml)|' +
        '[^/]+\\.(pem|key|p8|p12|pfx|ppk|jks|keystore|tfvars(\\.json)?|tfstate))$',
    'i',
);
// Denied also when the project has no such file yet.
const SECRET_NAMES = ['.env', '.npmrc', '*.pem', '*.key', '*.p12', '*.pfx'];
// Windows starts no program with a command line above 32,767 characters.
const MAX_NAMES_CHARS = 10_000;
// Files that no fix needs. Some make an editor, git or CI run code. Only the CLI writes
// flarenet.json.
const PROTECTED = new RegExp(
    '^flarenet\\.json$|' +
        '(^|/)\\.(github|gitlab|circleci|buildkite|husky|githooks|yarn)/|' +
        '(^|/)\\.(vscode|vs|idea|zed|devcontainer|claude|cursor|gemini|codex|windsurf)/|' +
        '(^|/)(CLAUDE\\.md|AGENTS\\.md|GEMINI\\.md|\\.mcp\\.json|\\.(cursor|windsurf)rules|' +
        '\\.gitattributes|\\.gitmodules|\\.lfsconfig|\\.?lefthook\\.ya?ml|' +
        '\\.pre-commit-config\\.yaml|\\.(gitlab-ci|travis)\\.yml|Jenkinsfile|' +
        '(azure|bitbucket)-pipelines\\.yml|\\.devcontainer\\.json|\\.?mise\\.toml|' +
        '\\.yarnrc(\\.yml)?|\\.pnpmfile\\.cjs|\\.pnp\\.c?js|bunfig\\.toml|' +
        'package-lock\\.json|npm-shrinkwrap\\.json|yarn\\.lock|pnpm-lock\\.yaml|bun\\.lockb?)$',
    'i',
);

interface LineCount {
    added: number;
    removed: number;
}
const NONE: LineCount = { added: 0, removed: 0 };

interface SnapshotFile {
    hash: string;
    /** Null when the file is too large to keep a copy of. */
    content: Buffer | null;
}

/** The files of a project at one moment, to find and put back the changes after it. */
export interface Snapshot {
    projectPath: string;
    /** Start of the run, which also tells its undo record from an earlier one. */
    takenAt: string;
    files: Map<string, SnapshotFile>;
}

/** A file that differs from a snapshot. */
export interface FileChange extends LineCount {
    file: string;
    kind: 'changed' | 'created' | 'deleted';
    /** Hash of the file now, or null when it is deleted. */
    hash: string | null;
}

/** Returns true for a file that a fix must never change, such as .env or a lockfile. */
export function isProtected(file: string): boolean {
    return PROTECTED.test(file) || isSecretFile(file);
}

/** Returns true for a file that holds secret values, such as .env but not .env.example. */
export function isSecretFile(file: string): boolean {
    return SECRET_FILE.test(file);
}

/** Lists the names of files that hold secret values, with those in the project. */
export async function listSecretNames(projectPath: string): Promise<string[]> {
    const ignore = ['**/node_modules/**', '**/.git/**'];
    const options = { cwd: projectPath, dot: true, nodir: true, posix: true, ignore };
    const found = (await glob('**/*', options)).filter(isSecretFile);
    const names = [...new Set([...SECRET_NAMES, ...found.map((file) => path.basename(file))])];
    if (names.join('').length > MAX_NAMES_CHARS) {
        throw new Error(`The project has too many files with secrets (${found.length}).`);
    }
    return names;
}

/** Keeps the hash of every file, and a copy of each that is small enough. */
export async function takeSnapshot(projectPath: string): Promise<Snapshot> {
    const files = new Map<string, SnapshotFile>();
    let kept = 0;
    for (const file of await listFiles(projectPath)) {
        const fullPath = path.join(projectPath, file);
        const stats = await statFile(fullPath);
        if (!stats) continue;

        const fits = stats.size <= MAX_KEPT_FILE && kept + stats.size <= MAX_KEPT_TOTAL;
        const keep = (fits || isProtected(file)) && stats.size <= MAX_HASHED_FILE;
        if (!keep) {
            files.set(file, { hash: await hashWithStats(fullPath, stats), content: null });
            continue;
        }
        const content = await fs.readFile(fullPath);
        kept += stats.size;
        files.set(file, { hash: hashOf(content), content });
    }
    return { projectPath, takenAt: new Date().toISOString(), files };
}

/** Lists the files that are different from the snapshot. */
export async function findChanges(snapshot: Snapshot): Promise<FileChange[]> {
    const { projectPath, files } = snapshot;
    const current = await listFiles(projectPath);
    const changes: FileChange[] = [];
    for (const file of current) {
        const fullPath = path.join(projectPath, file);
        const before = files.get(file);
        const hash = await hashFile(fullPath);
        if (!hash || before?.hash === hash) continue;

        const kind = before ? 'changed' : 'created';
        const after = await readSmall(fullPath);
        // Lines are counted only when both sides are known.
        const lines = after && before?.content !== null ? countLines(before?.content, after) : NONE;
        changes.push({ file, kind, hash, ...lines });
    }
    const now = new Set(current);
    for (const [file, { content }] of files) {
        if (now.has(file)) continue;
        changes.push({ file, kind: 'deleted', hash: null, ...countLines(content, null) });
    }
    return changes.sort((a, b) => a.file.localeCompare(b.file));
}

/** Puts files back as the snapshot has them. Returns the files it has no copy of. */
export async function restoreFiles(snapshot: Snapshot, files: string[]): Promise<string[]> {
    const missing: string[] = [];
    for (const file of files) {
        const fullPath = path.join(snapshot.projectPath, file);
        const before = snapshot.files.get(file);
        if (!before) await fs.remove(fullPath);
        else if (before.content) await fs.outputFile(fullPath, before.content);
        else missing.push(file);
    }
    return missing;
}

/** Hash of a file, or null when it does not exist. */
export async function hashFile(fullPath: string): Promise<string | null> {
    const stats = await statFile(fullPath);
    return stats ? hashWithStats(fullPath, stats) : null;
}

async function hashWithStats(fullPath: string, stats: fs.Stats): Promise<string> {
    if (stats.size > MAX_HASHED_FILE) return `size:${stats.size}:${stats.mtimeMs}`;
    return hashOf(await fs.readFile(fullPath));
}

function hashOf(content: Buffer): string {
    return createHash('sha256').update(content).digest('hex');
}

// Skips links, because the file behind one can be outside the project.
async function statFile(fullPath: string): Promise<fs.Stats | null> {
    const stats = await fs.lstat(fullPath).catch(() => null);
    return stats?.isFile() ? stats : null;
}

async function listFiles(projectPath: string): Promise<string[]> {
    const options = { cwd: projectPath, dot: true, nodir: true, posix: true, ignore: SKIPPED };
    const files = await glob('**/*', options);

    const output = await runGit(projectPath, ['ls-files', '-z', '--', ...OUTPUT_DIRS]);
    const committed = output?.split('\0').filter(Boolean) ?? [];
    // Git also lists a file that is deleted but not committed.
    const existing = committed.filter((file) => isFileInProject(projectPath, file));
    return [...new Set([...files, ...existing])];
}

async function readSmall(fullPath: string): Promise<Buffer | null> {
    const stats = await statFile(fullPath);
    return stats && stats.size <= MAX_KEPT_FILE ? fs.readFile(fullPath) : null;
}

// Counts the lines that only one side has. Enough to show how large a change is.
function countLines(before: Buffer | null | undefined, after: Buffer | null): LineCount {
    const counts = new Map<string, number>();
    for (const line of linesOf(before ?? null)) {
        counts.set(line, (counts.get(line) ?? 0) + 1);
    }
    let added = 0;
    for (const line of linesOf(after)) {
        const left = counts.get(line) ?? 0;
        if (left > 0) counts.set(line, left - 1);
        else added++;
    }
    const removed = [...counts.values()].reduce((sum, count) => sum + count, 0);
    return { added, removed };
}

function linesOf(content: Buffer | null): string[] {
    const text = content?.toString('utf-8') ?? '';
    return text ? text.replace(/\r?\n$/, '').split(/\r?\n/) : [];
}
