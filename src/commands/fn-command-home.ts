import * as p from '@clack/prompts';
import type { Command } from 'commander';
import { showLogo } from '../ui/fn-ui-banner.js';
import { printRow } from '../ui/fn-ui-layout.js';
import { FLARENET_FILE } from '../utils/fn-util-flarenet-file.js';
import { isFileInProject } from '../utils/fn-util-safe-file.js';
import { isInteractive, pc, terminalWidth } from '../utils/fn-util-terminal.js';
import { plainText } from '../utils/fn-util-text.js';
import { CLI_VERSION } from '../utils/fn-util-version.js';

const NAME_WIDTH = 12;
const MENU_MARGIN = 8;
const OTHER_CHOICES = [
    { value: 'help', label: labelOf('help', 'Show every command and option') },
    { value: 'exit', label: labelOf('exit', 'Close the menu') },
];

/** Shows the start screen, and runs the command that the user picks from the menu. */
export async function runHome(program: Command): Promise<void> {
    if (!isInteractive()) {
        program.outputHelp();
        return;
    }
    showLogo();
    console.log(`\n  ${program.description()} ${pc.dim(`v${CLI_VERSION}`)}\n`);
    showProject(process.cwd());
    console.log();

    const choice = await p.select({
        message: 'What do you want to do?',
        options: [
            ...program.commands.map((command) => ({
                value: command.name(),
                label: labelOf(command.name(), command.description()),
            })),
            ...OTHER_CHOICES,
        ],
    });
    if (p.isCancel(choice) || choice === 'exit') return;
    if (choice === 'help') program.outputHelp();
    else await program.parseAsync([choice], { from: 'user' });
}

function showProject(folder: string): void {
    const isProject = isFileInProject(folder, 'package.json');
    const hasConfig = isFileInProject(folder, FLARENET_FILE);
    printRow(pc.cyan, 'folder', plainText(folder));
    if (!isProject) printRow(pc.cyan, 'status', pc.yellow('No package.json in this folder'));
    else if (hasConfig) printRow(pc.cyan, 'status', pc.green(`${FLARENET_FILE} is in place`));
    else printRow(pc.cyan, 'status', `${FLARENET_FILE} is not written yet`);
}

// A label that needs two lines breaks the redraw of the menu, so it is cut.
function labelOf(name: string, description: string): string {
    const width = Math.max(0, terminalWidth() - NAME_WIDTH - MENU_MARGIN);
    return `${name.padEnd(NAME_WIDTH)}${pc.dim(description.slice(0, width))}`;
}
