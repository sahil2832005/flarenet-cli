import path from 'node:path';
import type { CheckResult, Issue } from '../types/fn-type-analyzer.js';
import { failed, passed } from '../utils/fn-util-check-result.js';
import { listFiles, readFiles } from '../utils/fn-util-files.js';

// Keep in sync with envValuePattern in the backend's validators.go.
const ENV_VALUE = /^[A-Z_]+=.{3,}/;
const TEMPLATE_FILES = new Set(['.env.example', '.env.sample', '.env.template']);

/** Finds .env files that contain real values. */
export async function checkDotenv(projectPath: string): Promise<CheckResult> {
    const paths = await listFiles(projectPath, '**/.env*', { dot: true });
    const envPaths = paths.filter((filePath) => !TEMPLATE_FILES.has(path.basename(filePath)));
    const files = await readFiles(projectPath, envPaths);
    const issues = files
        .filter((file) => hasRealValue(file.content))
        .map((file) => committedEnvIssue(file.path));

    return issues.length > 0
        ? failed(...issues)
        : passed('No committed .env files with real values');
}

function hasRealValue(content: string): boolean {
    return content.split('\n').some((line) => ENV_VALUE.test(line.trim()));
}

function committedEnvIssue(filePath: string): Issue {
    return {
        id: `committed-dotenv-${filePath}`,
        severity: 'critical',
        title: `Committed .env file with real values: ${filePath}`,
        file: filePath,
        current: `${filePath} contains real secret values and will be uploaded with your code`,
        required:
            `${filePath} must be in .gitignore. ` + 'Commit only .env.example, with empty values.',
        fix:
            `Add "${filePath}" to .gitignore, ` +
            `create a "${path.basename(filePath)}.example" with empty values, ` +
            'and remove real values from the committed file',
    };
}
