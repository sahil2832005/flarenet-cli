import { Command } from 'commander';
import * as p from '@clack/prompts';
import pc from 'picocolors';
import path from 'node:path';
import ora from 'ora';
import { setupIDE, type IDETarget } from '../generator/ide-setup.js';
import { showBanner } from '../ui/banner.js';

const IDE_CONFIG: Record<IDETarget, { label: string; file: string }> = {
  cursor:   { label: 'Cursor',         file: '.cursor/rules/flarenet.mdc' },
  claude:   { label: 'Claude Code',    file: 'CLAUDE.md' },
  copilot:  { label: 'GitHub Copilot', file: '.github/copilot-instructions.md' },
  windsurf: { label: 'Windsurf',       file: '.windsurfrules' },
};

const ALL_IDES = Object.keys(IDE_CONFIG) as IDETarget[];

export const setupCommand = new Command('setup')
  .description('Set up FlarNet context in your IDE so your AI stays deployment-aware')
  .argument('[path]', 'Path to your project (defaults to current directory)', '.')
  .option('--all', 'Set up all supported IDEs')
  .option('--cursor', 'Set up Cursor')
  .option('--claude', 'Set up Claude Code')
  .option('--copilot', 'Set up GitHub Copilot')
  .option('--windsurf', 'Set up Windsurf')
  .action(async (
    projectPath: string,
    options: { all?: boolean; cursor?: boolean; claude?: boolean; copilot?: boolean; windsurf?: boolean }
  ) => {
    const resolvedPath = path.resolve(projectPath);
    const isInteractive = process.stdout.isTTY && process.stdin.isTTY;

    showBanner();
    p.intro(pc.dim(`Setting up IDE integration for ${pc.cyan(resolvedPath)}`));

    // Determine which IDEs to set up
    let targets: IDETarget[] = [];

    if (options.all) {
      targets = ALL_IDES;
    } else {
      const flagged = ALL_IDES.filter(ide => options[ide]);
      if (flagged.length > 0) {
        targets = flagged;
      } else if (isInteractive) {
        const chosen = await p.multiselect({
          message: 'Which IDEs should be set up with FlarNet context?',
          options: ALL_IDES.map(ide => ({
            value: ide,
            label: `${IDE_CONFIG[ide].label}  ${pc.dim(IDE_CONFIG[ide].file)}`,
          })),
          required: true,
        });
        if (p.isCancel(chosen)) { p.outro(pc.dim('Cancelled.')); return; }
        targets = chosen as IDETarget[];
      } else {
        // Non-interactive with no flags — set up all
        targets = ALL_IDES;
      }
    }

    // Run setup for each target
    for (const ide of targets) {
      const spinner = ora(`Setting up ${IDE_CONFIG[ide].label}...`).start();
      try {
        const result = await setupIDE(resolvedPath, ide);
        spinner.succeed(
          `${pc.bold(IDE_CONFIG[ide].label)}  ${pc.dim('→')}  ${pc.cyan(result.filePath)}`
        );
      } catch (err) {
        spinner.fail(`${IDE_CONFIG[ide].label}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    console.log('');
    p.note(
      targets.map(ide => `${IDE_CONFIG[ide].label}  ${pc.dim(IDE_CONFIG[ide].file)}`).join('\n'),
      'Files created'
    );

    p.outro(
      pc.green('✓ Done.') +
      pc.dim(' Your AI will now follow FlarNet requirements automatically.')
    );
  });
