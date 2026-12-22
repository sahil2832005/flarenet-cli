import fs from 'fs-extra';
import { glob } from 'glob';
import path from 'node:path';

/** A git control file that the run changed, which the CLI put back. */
export interface GitGuardFinding {
    /** Path shown to the user, such as ".git/hooks/pre-commit". */
    file: string;
    change: 'created' | 'modified' | 'deleted';
}

/** The git control files as they were before a run, to put them back after it. */
export interface GitControlSnapshot {
    /** Absolute path of the .git directory, or null when the project is not a git repo. */
    gitDir: string | null;
    /** Content of each watched file, keyed by its path inside .git. */
    files: Map<string, Buffer>;
}

// Executable or config-bearing git control files. A fix never needs to touch these, and a
// write here (such as a pre-commit hook) would run on the next git command. The snapshot and
// the diff both skip .git, so these would otherwise be invisible.
const WATCHED_FILES = ['config', 'info/attributes', 'info/exclude'];
const HOOKS_GLOB = 'hooks/*';

async function resolveGitDir(projectPath: string): Promise<string | null> {
    const dir = path.join(projectPath, '.git');
    // A worktree or submodule has .git as a file that points elsewhere, so only a real
    // directory is guarded here.
    const stats = await fs.stat(dir).catch(() => null);
    return stats?.isDirectory() ? dir : null;
}

async function listControlFiles(gitDir: string): Promise<string[]> {
    const found = new Set<string>();
    for (const name of WATCHED_FILES) {
        if (await fs.pathExists(path.join(gitDir, name))) found.add(name);
    }
    const hooks = await glob(HOOKS_GLOB, { cwd: gitDir, dot: true, nodir: true, posix: true });
    // `.sample` files are inert templates from `git init`; git never runs them.
    for (const name of hooks) if (!name.endsWith('.sample')) found.add(name);
    return [...found];
}

/** Keeps the content of the watched git control files before a run. */
export async function snapshotGitControl(projectPath: string): Promise<GitControlSnapshot> {
    const gitDir = await resolveGitDir(projectPath);
    const files = new Map<string, Buffer>();
    if (gitDir) {
        for (const name of await listControlFiles(gitDir)) {
            const content = await fs.readFile(path.join(gitDir, name)).catch(() => null);
            if (content) files.set(name, content);
        }
    }
    return { gitDir, files };
}

/** Puts any changed git control file back as it was, and reports what the run did. */
export async function restoreGitControl(snapshot: GitControlSnapshot): Promise<GitGuardFinding[]> {
    const { gitDir, files } = snapshot;
    if (!gitDir) return [];
    const findings: GitGuardFinding[] = [];
    const shown = (name: string): string => `.git/${name}`;
    const now = new Set(await listControlFiles(gitDir));

    for (const name of now) {
        const full = path.join(gitDir, name);
        const current = await fs.readFile(full).catch(() => null);
        if (!current) continue;
        const before = files.get(name);
        if (!before) {
            await fs.remove(full);
            findings.push({ file: shown(name), change: 'created' });
        } else if (!before.equals(current)) {
            await fs.writeFile(full, before);
            findings.push({ file: shown(name), change: 'modified' });
        }
    }
    for (const [name, before] of files) {
        if (now.has(name)) continue;
        await fs.outputFile(path.join(gitDir, name), before);
        findings.push({ file: shown(name), change: 'deleted' });
    }
    return findings.sort((a, b) => a.file.localeCompare(b.file));
}
