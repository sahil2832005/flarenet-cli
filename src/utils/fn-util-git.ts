import { execa } from 'execa';
import { findProgram, PROGRAM_ENV } from './fn-util-program.js';

// Git before 2.31 does not read this setting from PROGRAM_ENV.
const SAFE_SETTINGS = ['-c', 'core.fsmonitor=false'];
// Git LFS runs the commands of lfs.extension from inside its own filter.
const PROJECT_FILTER = /^(local|worktree)\t(filter|lfs\.extension)\./im;

/** Runs git in a project. Returns its output, or null when it fails or git is not installed. */
export async function runGit(projectPath: string, args: string[]): Promise<string | null> {
    const git = findProgram('git');
    if (!git) return null;
    const options = { cwd: projectPath, env: PROGRAM_ENV, reject: false };
    const { exitCode, stdout } = await execa(git, [...SAFE_SETTINGS, ...args], options);
    return exitCode === 0 ? stdout : null;
}

/** Returns true when the project has changes that are not committed. */
export async function hasUncommittedChanges(projectPath: string): Promise<boolean> {
    // git status runs the filters that .git/config names, and no option turns them off.
    const settings = await runGit(projectPath, ['config', '--list', '--show-scope', '--name-only']);
    if (settings === null || PROJECT_FILTER.test(settings)) return false;

    const status = ['status', '--porcelain', '--ignore-submodules=all'];
    return Boolean((await runGit(projectPath, status))?.trim());
}
