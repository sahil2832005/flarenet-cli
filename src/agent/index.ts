import fs from 'fs-extra';
import path from 'node:path';
import type { ScanResult } from '../types/fn-type-scan.js';
import { countOf, displayAgentHeader, displayStep } from '../ui/fn-ui-agent-display.js';
import {
    findChanges,
    isProtected,
    restoreFiles,
    type FileChange,
    type Snapshot,
} from '../utils/fn-util-snapshot.js';
import { editWithClaudeCode } from './fn-agent-claude-code.js';
import { buildSystemPrompt } from './fn-agent-system-prompt.js';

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
}

/** Lets Claude Code fix the issues of a project, from the snapshot taken just before. */
export async function runAgent(result: ScanResult, before: Snapshot): Promise<AgentRun> {
    displayAgentHeader('Claude Code', `fixing ${countOf(result.issues.length, 'issue')}`);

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
    const dependenciesBefore = dependenciesOf(before.files.get('package.json')?.content ?? null);
    return {
        changes: found.filter(({ file }) => !isProtected(file)),
        reverted,
        dependenciesChanged: dependenciesOf(await readIfExists(packageFile)) !== dependenciesBefore,
    };
}

// The dependency fields as one text, so that two versions of package.json can be compared.
function dependenciesOf(content: Buffer | null): string {
    try {
        const pkg = JSON.parse(content?.toString('utf-8') ?? '{}') as Record<string, unknown>;
        return JSON.stringify(DEPENDENCY_FIELDS.map((field) => pkg[field] ?? null));
    } catch {
        return content?.toString('utf-8') ?? '';
    }
}

async function readIfExists(file: string): Promise<Buffer | null> {
    return (await fs.pathExists(file)) ? fs.readFile(file) : null;
}
