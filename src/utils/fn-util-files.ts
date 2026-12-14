import path from 'node:path';
import fs from 'fs-extra';
import { glob } from 'glob';

export const SOURCE_FILES = '**/*.{js,ts,mjs,cjs}';
export const TEST_FILES = ['**/*.test.*', '**/*.spec.*'];

const IGNORED_DIRS = ['node_modules/**', '.git/**', 'dist/**', 'build/**', '.next/**'];

interface ProjectFile {
    path: string;
    content: string;
}

/** Lists project files that match a pattern, as paths relative to the project. */
export async function listFiles(
    projectPath: string,
    pattern: string,
    options: { ignore?: string[]; dot?: boolean } = {},
): Promise<string[]> {
    return glob(pattern, {
        cwd: projectPath,
        ignore: [...IGNORED_DIRS, ...(options.ignore ?? [])],
        dot: options.dot ?? false,
        nodir: true,
    });
}

/** Reads files relative to the project. Skips files that cannot be read. */
export async function readFiles(projectPath: string, paths: string[]): Promise<ProjectFile[]> {
    const files: ProjectFile[] = [];

    for (const filePath of paths) {
        try {
            const content = await fs.readFile(path.join(projectPath, filePath), 'utf-8');
            files.push({ path: filePath, content });
        } catch {
            continue;
        }
    }

    return files;
}
