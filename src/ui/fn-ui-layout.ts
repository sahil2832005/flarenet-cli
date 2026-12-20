import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { pc, terminalWidth } from '../utils/fn-util-terminal.js';

type Paint = (text: string) => string;

const INDENT = '  ';
const LABEL_WIDTH = 11;
const MAX_DIVIDER = 72;
const LINE = String.fromCodePoint(0x2500);
const PLAIN_PATH = /^[\p{L}\p{N}\p{M}_./\\:~][\p{L}\p{N}\p{M}_./\\:~-]*$/u;
// No shell gives these a meaning between double quotes.
const QUOTED_PATH = /^[\p{L}\p{N}\p{M}_./\\:~][\p{L}\p{N}\p{M}_./\\:~ &;|<>()[\]{}'+=,@#^-]*$/u;

/** Prints the title of a section, with an empty line above it. */
export function printHeading(title: string): void {
    console.log(`\n${pc.bold(title)}`);
}

/** Prints a label and its text. The next lines of a long text start below the first. */
export function printRow(paint: Paint, label: string, text: string): void {
    const indent = INDENT.length + LABEL_WIDTH;
    const [first, ...rest] = wrap(text, terminalWidth() - indent);
    console.log(`${INDENT}${paint(label.padEnd(LABEL_WIDTH))}${first}`);
    for (const line of rest) console.log(' '.repeat(indent) + line);
}

/** Prints a line across the terminal. */
export function printDivider(): void {
    console.log(pc.dim(LINE.repeat(Math.min(terminalWidth(), MAX_DIVIDER))));
}

/** Splits text into lines of the given width. Color codes do not count. */
export function wrap(text: string, width: number): string[] {
    const lines = [''];
    for (const word of text.split(' ')) {
        const last = lines[lines.length - 1];
        const joined = last ? `${last} ${word}` : word;
        if (last && stripVTControlCharacters(joined).length > width) lines.push(word);
        else lines[lines.length - 1] = joined;
    }
    return lines;
}

/** Gives a count with its noun, such as "1 issue" or "2 issues". */
export function countOf(count: number, noun: string): string {
    return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * Returns a command for a project, with its path when it is not the current folder. The user
 * copies it, so a path that a shell could run as code is left out.
 */
export function commandFor(name: string, projectPath: string): string {
    const relative = path.relative(process.cwd(), projectPath);
    if (!relative) return `flarenet ${name}`;
    if (PLAIN_PATH.test(relative)) return `flarenet ${name} ${relative}`;
    if (QUOTED_PATH.test(relative)) return `flarenet ${name} "${relative}"`;
    return `flarenet ${name} (run it inside the project folder)`;
}
