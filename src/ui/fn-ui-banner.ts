import { hasTrueColor, pc, terminalWidth } from '../utils/fn-util-terminal.js';
import { CLI_VERSION } from '../utils/fn-util-version.js';
import { printDivider } from './fn-ui-layout.js';

type Color = [red: number, green: number, blue: number];

const NAME = 'FlareNet CLI';
const INDENT = '  ';
// Each character stands for one of BLOCKS, because the code is plain ASCII.
const LOGO = [
    '#######7##7      #####7 ######7 #######7###7   ##7#######7########7',
    '##r====J##|     ##r==##7##r==##7##r====J####7  ##|##r====JL==##r==J',
    '#####7  ##|     #######|######rJ#####7  ##r##7 ##|#####7     ##|',
    '##r==J  ##|     ##r==##|##r==##7##r==J  ##|L##7##|##r==J     ##|',
    '##|     #######7##|  ##|##|  ##|#######7##| L####|#######7   ##|',
    'L=J     L======JL=J  L=JL=J  L=JL======JL=J  L===JL======J   L=J',
];
const LOGO_WIDTH = Math.max(...LOGO.map((line) => line.length));
const BLOCKS: Record<string, number> = {
    '#': 0x2588,
    '=': 0x2550,
    '|': 0x2551,
    r: 0x2554,
    '7': 0x2557,
    L: 0x255a,
    J: 0x255d,
};
// The colors of the FlareNet website, readable on a dark and on a light background.
const GRADIENT_START: Color = [59, 130, 246];
const GRADIENT_END: Color = [20, 190, 215];

/** Prints the line at the top of every command. */
export function showBanner(command: string): void {
    const name = pc.bold(gradient(NAME, NAME.length));
    console.log(`\n${name} ${pc.dim(`v${CLI_VERSION}`)}  ${command}`);
    printDivider();
}

/** Prints the large logo, or only the name when the terminal is narrow. */
export function showLogo(): void {
    console.log();
    if (terminalWidth() < LOGO_WIDTH + INDENT.length) {
        console.log(INDENT + pc.bold(gradient(NAME, NAME.length)));
        return;
    }
    for (const line of LOGO) {
        const blocks = line.replace(/\S/g, (char) => String.fromCodePoint(BLOCKS[char]));
        console.log(INDENT + gradient(blocks, LOGO_WIDTH));
    }
}

function gradient(text: string, width: number): string {
    if (!hasTrueColor()) return pc.cyan(text);
    const colored = [...text].map((char, column) => {
        const color = GRADIENT_START.map((start, part) =>
            Math.round(start + ((GRADIENT_END[part] - start) * column) / width),
        );
        return char === ' ' ? char : `\x1b[38;2;${color.join(';')}m${char}`;
    });
    return `${colored.join('')}\x1b[39m`;
}
