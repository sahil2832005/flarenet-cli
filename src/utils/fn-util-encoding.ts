import fs from 'fs-extra';
import path from 'node:path';
import { isFileInProject, writeInProject } from './fn-util-safe-file.js';

// The two bytes that start a UTF-16 file are not valid UTF-8, so each is read as this character.
const UTF16_MARK = /^\uFFFD{2}/;

/** Returns true for text of a UTF-16 file that was read as UTF-8. */
export function isUtf16(content: string): boolean {
    return UTF16_MARK.test(content) && content.includes('\0');
}

/** Saves a UTF-16 file again in UTF-8, with the same text. Refuses any other file. */
export async function saveAsUtf8(projectPath: string, file: string): Promise<void> {
    if (!isFileInProject(projectPath, file)) throw new Error(`${file} is not in the project.`);
    const text = decodeUtf16(await fs.readFile(path.join(projectPath, file)));
    if (text === null) throw new Error(`${file} is not a valid UTF-16 file. It was not changed.`);
    await writeInProject(projectPath, file, text);
}

function decodeUtf16(bytes: Buffer): string | null {
    const mark = bytes.subarray(0, 2).toString('hex');
    if (mark !== 'fffe' && mark !== 'feff') return null;
    const encoding = mark === 'fffe' ? 'utf-16le' : 'utf-16be';
    try {
        const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
        // Text has no null characters, so one here means that the file is something else.
        return text.includes('\0') ? null : text;
    } catch {
        return null;
    }
}
