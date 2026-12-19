import picocolors from 'picocolors';

/** Read here and not by commander, because the colors are set before it starts. */
export const NO_COLOR_FLAG = '--no-color';
const MAX_WIDTH = 100;
const DEFAULT_WIDTH = 80;
const TRUE_COLOR_BITS = 24;

/** The colors of the CLI. Off in a file or a pipe, and when the user turns them off. */
// Changes the shared object, so that the prompts library follows the same choice.
export const pc = Object.assign(picocolors, picocolors.createColors(hasColor()));

/** Returns true when the CLI can ask the user questions. */
export function isInteractive(): boolean {
    return Boolean(process.stdout.isTTY && process.stdin.isTTY);
}

/** Returns the usable width. Text in a file or a pipe is not split into lines. */
export function terminalWidth(): number {
    if (!process.stdout.isTTY) return Infinity;
    return Math.min(process.stdout.columns || DEFAULT_WIDTH, MAX_WIDTH);
}

/** Returns true when the terminal shows every color, which a gradient needs. */
export function hasTrueColor(): boolean {
    if (!pc.isColorSupported || !process.stdout.isTTY) return false;
    return process.stdout.getColorDepth() >= TRUE_COLOR_BITS;
}

// Without this check, picocolors writes color codes to files on Windows.
function hasColor(): boolean {
    const { FORCE_COLOR, NO_COLOR, TERM } = process.env;
    if (NO_COLOR || TERM === 'dumb' || process.argv.includes(NO_COLOR_FLAG)) return false;
    if (FORCE_COLOR) return FORCE_COLOR !== '0';
    return Boolean(process.stdout.isTTY);
}
