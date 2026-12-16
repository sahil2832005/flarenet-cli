#!/usr/bin/env node
import { Command } from 'commander';
import { normalizeCommand } from '../src/commands/fn-command-normalize.js';
import { scanCommand } from '../src/commands/fn-command-scan.js';
import { setupCommand } from '../src/commands/fn-command-setup.js';
import { CLI_VERSION } from '../src/utils/fn-util-version.js';

const program = new Command();

program
    .name('flarenet')
    .description('Prepares a Node.js backend for FlareNet')
    .version(CLI_VERSION);

program.addCommand(scanCommand);
program.addCommand(normalizeCommand);
program.addCommand(setupCommand);

program.parse(process.argv);
