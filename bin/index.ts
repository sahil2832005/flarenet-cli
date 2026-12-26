#!/usr/bin/env node
import { Command } from 'commander';
import { connectCommand } from '../src/commands/fn-command-connect.js';
import { runHome } from '../src/commands/fn-command-home.js';
import { normalizeCommand } from '../src/commands/fn-command-normalize.js';
import { scanCommand } from '../src/commands/fn-command-scan.js';
import { setupCommand } from '../src/commands/fn-command-setup.js';
import { undoCommand } from '../src/commands/fn-command-undo.js';
import { verifyCommand } from '../src/commands/fn-command-verify.js';
import { formatHelp } from '../src/ui/fn-ui-help.js';
import { exitWithError } from '../src/utils/fn-util-error.js';
import { NO_COLOR_FLAG, pc } from '../src/utils/fn-util-terminal.js';
import { CLI_VERSION } from '../src/utils/fn-util-version.js';

const COMMANDS = [
    scanCommand,
    verifyCommand,
    normalizeCommand,
    undoCommand,
    connectCommand,
    setupCommand,
];

const program = new Command('flarenet')
    .description('Prepare your Node.js backend for FlareNet')
    .version(CLI_VERSION, '-v, --version', 'Print the version')
    .helpOption('-h, --help', 'Show the help')
    .configureHelp({ formatHelp })
    .configureOutput({
        outputError: (text, write) => write(text.replace(/^error:/, pc.red('error'))),
    })
    .showHelpAfterError('Run flarenet --help to see every command.');

for (const command of COMMANDS) program.addCommand(command.copyInheritedSettings(program));

try {
    const args = process.argv.slice(2).filter((arg) => arg !== NO_COLOR_FLAG);
    if (args.length === 0) await runHome(program);
    else await program.parseAsync(args, { from: 'user' });
} catch (error) {
    exitWithError('Stopped', error);
}
