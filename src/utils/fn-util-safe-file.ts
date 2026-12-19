import fs from 'fs-extra';
import path from 'node:path';

// Larger files are not code or settings that a person wrote.
const MAX_FILE_BYTES = 512 * 1024;

/**
 * Reads a file of the project. Null for a large file, and for a link, which can lead to a
 * private file, to a device that never ends or to the network share of an attacker.
 */
export async function readInProject(projectPath: string, file: string): Promise<string | null> {
    const filePath = path.join(projectPath, file);
    const stats = await fs.lstat(filePath).catch(() => null);
    if (!stats?.isFile() || stats.size > MAX_FILE_BYTES) return null;
    const text = await fs.readFile(filePath, 'utf-8').catch(() => null);
    return text?.replace(/^\uFEFF/, '') ?? null;
}

/** Writes a file of the project. Refuses a link, because it can lead out of the project. */
export async function writeInProject(
    projectPath: string,
    file: string,
    content: string,
): Promise<void> {
    await refuseLink(projectPath, file);
    await fs.writeFile(path.join(projectPath, file), content, 'utf-8');
}

/** Throws when a file of the project is a link. */
export async function refuseLink(projectPath: string, file: string): Promise<void> {
    const stats = await fs.lstat(path.join(projectPath, file)).catch(() => null);
    if (stats?.isSymbolicLink()) {
        throw new Error(`${file} is a link to another file. Delete the link and run again.`);
    }
}

/** Returns true for a file of the project, and false for a link. */
export function isFileInProject(projectPath: string, file: string): boolean {
    const filePath = path.join(projectPath, file);
    return fs.lstatSync(filePath, { throwIfNoEntry: false })?.isFile() ?? false;
}

/** Returns true when a folder on the way to a file is a link. */
export function isBehindLink(projectPath: string, file: string): boolean {
    const folders = file.split('/').slice(0, -1);
    return folders.some((_folder, index) => {
        const folder = path.join(projectPath, ...folders.slice(0, index + 1));
        return fs.lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
    });
}
