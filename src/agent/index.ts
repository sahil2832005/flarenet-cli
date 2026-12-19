import fs from 'fs-extra';
import path from 'node:path';
import type { ScanResult } from '../types/fn-type-scan.js';
import { countOf, displayStep, displayWork } from '../ui/fn-ui-agent-display.js';
import {
    findChanges,
    isProtected,
    restoreFiles,
    type FileChange,
    type Snapshot,
} from '../utils/fn-util-snapshot.js';
import { isObject } from '../utils/fn-util-json.js';
import { editWithClaudeCode } from './fn-agent-claude-code.js';
import { buildSystemPrompt } from './fn-agent-system-prompt.js';

const INSTALL_SCRIPTS = /^((pre|post)?(install|prepare)|(pre|post)?prepublish|dependencies)$/;
const DEPENDENCY_FIELDS = [
    'dependencies',
    'devDependencies',
    'optionalDependencies',
    'peerDependencies',
];

/** What one run of Claude Code changed. */
export interface AgentRun {
    changes: FileChange[];
    /** Protected files that Claude Code changed, which the CLI put back. */
    reverted: string[];
    /** True when the dependencies changed, because the lockfile must then be updated. */
    dependenciesChanged: boolean;
    /** Packages that package.json did not name before. */
    newPackages: string[];
    /** New or changed scripts that the package manager runs by itself on an install. */
    installScripts: string[];
}

/** Lets Claude Code fix the issues of a project, from the snapshot taken just before. */
export async function runAgent(result: ScanResult, before: Snapshot): Promise<AgentRun> {
    displayWork(`fixing ${countOf(result.issues.length, 'issue')}`);

    let failure: unknown = null;
    try {
        await editWithClaudeCode(before.projectPath, buildSystemPrompt(result), displayStep);
    } catch (error) {
        failure = error;
    }
    // Puts protected files back, such as .env and flarenet.json, even when the run fails.
    const found = await findChanges(before);
    const reverted = found.filter(({ file }) => isProtected(file)).map(({ file }) => file);
    await restoreFiles(before, reverted);
    if (failure) throw failure;

    const packageFile = path.join(before.projectPath, 'package.json');
    const packageBefore = readPackage(before.files.get('package.json')?.content ?? null);
    const packageAfter = readPackage(await readIfExists(packageFile));
    const known = packagesOf(packageBefore);
    const scripts = textsIn(packageAfter.scripts);
    const scriptsBefore = new Map(textsIn(packageBefore.scripts));
    return {
        changes: found.filter(({ file }) => !isProtected(file)),
        reverted,
        dependenciesChanged: dependenciesOf(packageAfter) !== dependenciesOf(packageBefore),
        newPackages: packagesOf(packageAfter).filter((name) => !known.includes(name)),
        installScripts: scripts
            .filter(([name, script]) => scriptsBefore.get(name) !== script)
            .map(([name]) => name)
            .filter((name) => INSTALL_SCRIPTS.test(name)),
    };
}

// The dependency fields as one text, so that two versions of package.json can be compared.
function dependenciesOf(pkg: Record<string, unknown>): string {
    return JSON.stringify(DEPENDENCY_FIELDS.map((field) => pkg[field] ?? null));
}

function packagesOf(pkg: Record<string, unknown>): string[] {
    return DEPENDENCY_FIELDS.flatMap((field) => textsIn(pkg[field]).map(([name]) => name));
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
