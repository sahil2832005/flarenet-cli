import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';
import { onTestFinished } from 'vitest';
import { scanProject } from '../src/scanner/index.js';
import type { Answers, ScanResult } from '../src/types/fn-type-scan.js';

type Files = Record<string, string | null>;

/** Code of a server that follows every rule. */
export const SERVER = `
const express = require('express');
const app = express();
app.get('/health', (req, res) => res.json({ status: 'ok' }));
const server = app.listen(process.env.PORT || 3000);
process.on('SIGTERM', () => server.close(() => process.exit(0)));
`;

/** Package file of a project that follows every rule. */
export const READY_PACKAGE = {
    name: 'api',
    scripts: { start: 'node index.js' },
    engines: { node: '24.x' },
    dependencies: { express: '^5.0.0' },
};

/** Creates a temporary project from file contents. Removed when the test ends. */
export async function createProject(files: Files = {}): Promise<string> {
    const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'flarenet-'));
    onTestFinished(() => fs.remove(projectPath));

    for (const [filePath, content] of Object.entries(files)) {
        if (content !== null) await fs.outputFile(path.join(projectPath, filePath), content);
    }
    return projectPath;
}

/** Scans a project that follows every rule, with some files changed. Null removes a file. */
export async function scanWith(files: Files = {}, answers?: Answers): Promise<ScanResult> {
    const projectPath = await createProject({
        'package.json': JSON.stringify(READY_PACKAGE),
        'package-lock.json': '{}',
        'index.js': SERVER + importAll(Object.keys(files)),
        ...files,
    });
    return scanProject(projectPath, answers);
}

function importAll(files: string[]): string {
    return files
        .filter((file) => /^(?!tests\/|index\.).+\.[jt]s$/.test(file))
        .map((file) => `require('./${file}');\n`)
        .join('');
}

/** Creates the content of a package file with extra settings. */
export function packageWith(changes: object): string {
    return JSON.stringify({ ...READY_PACKAGE, ...changes });
}
