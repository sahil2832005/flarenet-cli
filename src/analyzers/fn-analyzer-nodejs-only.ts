import path from 'node:path';
import type { CheckResult } from '../types/fn-type-analyzer.js';
import { failed, passed } from '../utils/fn-util-check-result.js';
import { listFiles } from '../utils/fn-util-files.js';

const MAX_FILES_SHOWN = 3;

// Keep in sync with foreignSourceExts in the backend's validators.go.
const FOREIGN_EXTENSIONS: Record<string, string> = {
    '.py': 'Python',
    '.rb': 'Ruby',
    '.php': 'PHP',
    '.go': 'Go',
    '.java': 'Java',
    '.cs': 'C#',
    '.rs': 'Rust',
    '.cpp': 'C++',
    '.c': 'C',
};

/** Checks that the project has no source files in other languages. */
export async function checkNodeJSOnly(projectPath: string): Promise<CheckResult> {
    const filesByLanguage = new Map<string, string[]>();

    for (const filePath of await listFiles(projectPath, '**/*')) {
        const language = FOREIGN_EXTENSIONS[path.extname(filePath).toLowerCase()];
        if (!language) continue;
        filesByLanguage.set(language, [...(filesByLanguage.get(language) ?? []), filePath]);
    }

    const [firstFile] = [...filesByLanguage.values()].flat();
    if (!firstFile) return passed('Node.js-only project (no foreign language files)');

    const summary = [...filesByLanguage]
        .map(([language, files]) => `${language}: ${summarizeFiles(files)}`)
        .join('; ');

    return failed({
        id: 'non-nodejs-files',
        severity: 'critical',
        title: 'Non-Node.js source files found',
        file: firstFile,
        current: summary,
        required: 'FlareNet only deploys Node.js projects. Remove all non-JS/TS source files',
        fix: `Remove or move outside the repo: ${summary}`,
    });
}

function summarizeFiles(files: string[]): string {
    const shown = files.slice(0, MAX_FILES_SHOWN).join(', ');
    const hiddenCount = files.length - MAX_FILES_SHOWN;
    return hiddenCount > 0 ? `${shown} (+${hiddenCount} more)` : shown;
}
