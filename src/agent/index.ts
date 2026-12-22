import fs from 'fs-extra';
import path from 'node:path';
import semver from 'semver';
import type { ScanResult } from '../types/fn-type-scan.js';
import { displayStep, displayWork } from '../ui/fn-ui-agent-display.js';
import { countOf } from '../ui/fn-ui-layout.js';
import {
    findChanges,
    isProtected,
    restoreFiles,
    type FileChange,
    type Snapshot,
} from '../utils/fn-util-snapshot.js';
import { isObject } from '../utils/fn-util-json.js';
import { findRiskyAdditions, type RiskFinding } from '../utils/fn-util-edit-risk.js';
import {
    restoreGitControl,
    snapshotGitControl,
    type GitGuardFinding,
} from '../utils/fn-util-git-guard.js';
import { editWithClaudeCode } from './fn-agent-claude-code.js';
import { buildSystemPrompt } from './fn-agent-system-prompt.js';

const INSTALL_SCRIPTS =
    /^((pre|post)?(install|prepare)|(pre|post)?prepublish|dependencies|pnpm:devPreinstall)$/;
const DEPENDENCY_FIELDS = [
    'dependencies',
    'devDependencies',
    'optionalDependencies',
    'peerDependencies',
];
// These replace packages anywhere in the tree, also ones that package.json does not name.
const OVERRIDE_FIELDS = ['overrides', 'resolutions', 'pnpm'];

export interface AgentRun {
    changes: FileChange[];
    /** Protected files that Claude Code changed, which the CLI put back. */
    reverted: string[];
    /** True when the dependencies changed, because the lockfile must then be updated. */
    dependenciesChanged: boolean;
    /** Packages that package.json did not name before, or now takes from another place. */
    newPackages: string[];
    /** New or changed scripts that the package manager runs by itself on an install. */
    installScripts: string[];
    /** Risky code that the run added to source files, such as a network call. */
    risks: RiskFinding[];
    /** Git control files that the run changed, such as a hook, which the CLI put back. */
    gitReverts: GitGuardFinding[];
}

/** Lets Claude Code fix the issues of a project, from the snapshot taken just before. */
export async function runAgent(result: ScanResult, before: Snapshot): Promise<AgentRun> {
    displayWork(`fixing ${countOf(result.issues.length, 'issue')}`);

    // The snapshot and the diff skip .git, so a write there (such as a pre-commit hook that
    // runs on the next commit) would go unseen. Keep the control files to put them back.
    const gitBefore = await snapshotGitControl(before.projectPath);

    let failure: unknown = null;
    try {
        await editWithClaudeCode(before.projectPath, buildSystemPrompt(result), displayStep);
    } catch (error) {
        failure = error;
    }
    // Puts protected files back, such as .env and flarenet.json, even when the run fails.
    const found = await findChanges(before);
    const reverted = found.filter(({ file }) => isProtected(file, before)).map(({ file }) => file);
    await restoreFiles(before, reverted);
    const gitReverts = await restoreGitControl(gitBefore);
    if (failure) throw failure;

    const packageFile = path.join(before.projectPath, 'package.json');
    const packageBefore = readPackage(before.files.get('package.json')?.content ?? null);
    const packageAfter = readPackage(await readIfExists(packageFile));
    const scripts = textsIn(packageAfter.scripts);
    const scriptsBefore = new Map(textsIn(packageBefore.scripts));
    const changes = found.filter(({ file }) => !isProtected(file, before));
    return {
        changes,
        reverted,
        dependenciesChanged: dependenciesOf(packageAfter) !== dependenciesOf(packageBefore),
        newPackages: newPackagesOf(packageBefore, packageAfter),
        installScripts: scripts
            .filter(([name, script]) => scriptsBefore.get(name) !== script)
            .map(([name]) => name)
            .filter((name) => INSTALL_SCRIPTS.test(name)),
        risks: await findRiskyAdditions(before, changes),
        gitReverts,
    };
}

function dependenciesOf(pkg: Record<string, unknown>): string {
    const fields = [...DEPENDENCY_FIELDS, ...OVERRIDE_FIELDS];
    return JSON.stringify(fields.map((field) => pkg[field] ?? null));
}

// A new version of a known package is fine. "npm:other@1", a URL or a git address is not.
function newPackagesOf(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
    const known = new Map(DEPENDENCY_FIELDS.flatMap((field) => textsIn(before[field])));
    const packages = DEPENDENCY_FIELDS.flatMap((field) => textsIn(after[field]))
        .filter(([name, source]) => {
            const isSame = known.get(name) === source;
            return !known.has(name) || (!isSame && !semver.validRange(String(source)));
        })
        .map(([name, source]) => (known.has(name) ? `${name} (${String(source)})` : name));
    const overrides = OVERRIDE_FIELDS.filter(
        (field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]),
    );
    return [...packages, ...overrides.map((field) => `"${field}" in package.json`)];
}

function textsIn(value: unknown): Array<[string, unknown]> {
    return Object.entries(isObject(value) ? value : {});
}

function readPackage(content: Buffer | null): Record<string, unknown> {
    try {
        const pkg: unknown = JSON.parse(content?.toString('utf-8') ?? '{}');
        return isObject(pkg) ? pkg : {};
    } catch {
        return {};
    }
}

async function readIfExists(file: string): Promise<Buffer | null> {
    return (await fs.pathExists(file)) ? fs.readFile(file) : null;
}
