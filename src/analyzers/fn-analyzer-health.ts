import path from 'node:path';
import fs from 'fs-extra';
import type { CheckResult } from '../types/fn-type-analyzer.js';
import { failed, passed } from '../utils/fn-util-check-result.js';
import { listFiles, readFiles, SOURCE_FILES } from '../utils/fn-util-files.js';

const HEALTH_ROUTE = /['"`]\/(?:health|ping|status|healthz|_health)['"`]/;

const SERVER_FILES = [
    'server.js',
    'server.ts',
    'app.js',
    'app.ts',
    'index.js',
    'index.ts',
    'src/server.ts',
    'src/app.ts',
    'src/index.ts',
];

/** Checks that the source contains a health route. */
export async function checkHealth(projectPath: string): Promise<CheckResult> {
    const files = await readFiles(projectPath, await listFiles(projectPath, SOURCE_FILES));
    if (files.some((file) => HEALTH_ROUTE.test(file.content))) {
        return passed('Health endpoint found');
    }

    return failed({
        id: 'missing-health-endpoint',
        severity: 'warning',
        title: 'No health endpoint found',
        file: await findServerFile(projectPath),
        current: 'No GET /health, /ping, or /status route',
        required: 'GET /health returns { status: "ok" }',
        fix:
            'Add a health check route:\n' +
            "  app.get('/health', (req, res) => res.json({ status: 'ok' }))",
    });
}

async function findServerFile(projectPath: string): Promise<string> {
    for (const file of SERVER_FILES) {
        if (await fs.pathExists(path.join(projectPath, file))) return file;
    }
    return 'server.js';
}
