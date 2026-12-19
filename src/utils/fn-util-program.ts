import fs from 'node:fs';
import path from 'node:path';

const EXTENSIONS = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''];
// npx and npm run put the programs of the project itself on PATH.
const PROJECT_PROGRAMS = /[\\/]node_modules[\\/]\.bin[\\/]?$/i;

/** Variables for every program that runs in a project, so that the project cannot misuse it. */
export const PROGRAM_ENV = {
    // Stops Windows from looking for programs in the current folder, which is the project.
    NoDefaultCurrentDirectoryInExePath: '1',
    // Wins over .git/config, which can name commands that git runs.
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'core.fsmonitor',
    GIT_CONFIG_VALUE_0: 'false',
    GIT_CONFIG_KEY_1: 'safe.bareRepository',
    GIT_CONFIG_VALUE_1: 'explicit',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_NO_LAZY_FETCH: '1',
    // Older git does not know the line above, and a fetch can run a command of .git/config.
    GIT_ALLOW_PROTOCOL: 'none',
};

/**
 * Finds an installed program in the folders of PATH, and returns its full path.
 * A name alone is not safe: Windows would first run a git.cmd that lies in the project.
 */
export function findProgram(name: string): string | null {
    const folders = (process.env.PATH ?? '')
        .split(path.delimiter)
        .filter((folder) => path.isAbsolute(folder) && !PROJECT_PROGRAMS.test(folder));
    const files = folders.flatMap((folder) =>
        EXTENSIONS.map((ext) => path.join(folder, name + ext)),
    );
    return files.find(isProgram) ?? null;
}

function isProgram(file: string): boolean {
    try {
        fs.accessSync(file, fs.constants.X_OK);
        return fs.statSync(file).isFile();
    } catch {
        return false;
    }
}
