import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';
import { onTestFinished } from 'vitest';

/** Creates a temporary project from file contents. Removed when the test ends. */
export async function createProject(files: Record<string, string> = {}): Promise<string> {
    const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'flarenet-'));
    onTestFinished(() => fs.remove(projectPath));

    for (const [filePath, content] of Object.entries(files)) {
        await fs.outputFile(path.join(projectPath, filePath), content);
    }
    return projectPath;
}
