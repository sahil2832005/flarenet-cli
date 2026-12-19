import fs from 'fs-extra';
import path from 'node:path';
import type { FlarenetConfig, ScanResult } from '../types/fn-type-scan.js';
import { writeInProject } from './fn-util-write.js';

/** The file that tells FlareNet how to host the project. Only the CLI writes it. */
export const FLARENET_FILE = 'flarenet.json';

export type WriteOutcome = 'created' | 'updated' | 'unchanged';

/** Returns why no fix can help the project, or null. Checked before any file changes. */
export function findFixBlocker({ unreadable, unsupported }: ScanResult): string | null {
    if (unreadable.length > 0) return 'Fix the syntax errors first.';
    if (unsupported.length > 0) return 'FlareNet cannot host this project yet.';
    return null;
}

/** Returns why flarenet.json cannot be written yet, or null when it can. */
export function findConfigBlocker(result: ScanResult): string | null {
    const blocker = findFixBlocker(result);
    if (blocker) return blocker;
    const { issues, questions } = result;
    const critical = issues.filter((issue) => issue.severity === 'critical').length;
    if (critical > 0) return `${critical} critical issue${critical === 1 ? ' is' : 's are'} open.`;
    if (questions.length > 0) {
        return `${questions.length} question${questions.length === 1 ? ' is' : 's are'} open.`;
    }
    return null;
}

/** Writes flarenet.json to the project root, with 4-space indent. */
export async function writeFlarenetFile(
    projectPath: string,
    config: FlarenetConfig,
): Promise<WriteOutcome> {
    const filePath = path.join(projectPath, FLARENET_FILE);
    const content = `${JSON.stringify(config, null, 4)}\n`;

    const exists = await fs.pathExists(filePath);
    if (exists) {
        const current = await fs.readFile(filePath, 'utf-8');
        if (current.replace(/\r\n/g, '\n') === content) return 'unchanged';
    }
    await writeInProject(projectPath, FLARENET_FILE, content);
    return exists ? 'updated' : 'created';
}
