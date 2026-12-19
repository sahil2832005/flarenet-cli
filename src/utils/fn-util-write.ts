import fs from 'fs-extra';
import path from 'node:path';

/** Writes a file of the project. Refuses a link, because it can lead out of the project. */
export async function writeInProject(
    projectPath: string,
    file: string,
    content: string,
): Promise<void> {
    const filePath = path.join(projectPath, file);
    const stats = await fs.lstat(filePath).catch(() => null);
    if (stats?.isSymbolicLink()) {
        throw new Error(`${file} is a link to another file. Delete the link and run again.`);
    }
    await fs.writeFile(filePath, content, 'utf-8');
}
