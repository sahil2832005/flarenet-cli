#!/usr/bin/env node
import { Command } from 'commander';
import { connectCommand } from '../src/commands/fn-command-connect.js';
import { normalizeCommand } from '../src/commands/fn-command-normalize.js';
import { scanCommand } from '../src/commands/fn-command-scan.js';
import { setupCommand } from '../src/commands/fn-command-setup.js';
import { undoCommand } from '../src/commands/fn-command-undo.js';
import { exitWithError } from '../src/utils/fn-util-error.js';
import { CLI_VERSION } from '../src/utils/fn-util-version.js';

const program = new Command();

program
    .name('flarenet')
    .description('Prepares a Node.js backend for FlareNet')
    .version(CLI_VERSION);

program.addCommand(scanCommand);
program.addCommand(normalizeCommand);
program.addCommand(undoCommand);
program.addCommand(setupCommand);
program.addCommand(connectCommand);

try {
    await program.parseAsync(process.argv);
} catch (error) {
    exitWithError('Stopped', error);
}
