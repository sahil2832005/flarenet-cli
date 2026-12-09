import { Command } from 'commander';
import { normalizeCommand } from '../src/commands/normalize.js';
import { setupCommand } from '../src/commands/setup.js';

const program = new Command();

program
  .name('flarenet')
  .description('FlarNet CLI — normalize, inspect, and manage your FlarNet deployments')
  .version('0.1.0');

program.addCommand(normalizeCommand);
program.addCommand(setupCommand);

program.parse(process.argv);
