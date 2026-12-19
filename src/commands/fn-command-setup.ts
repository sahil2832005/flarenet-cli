import * as p from '@clack/prompts';
import { Command } from 'commander';
import fs from 'fs-extra';
import path from 'node:path';
import pc from 'picocolors';
import { showBanner } from '../ui/fn-ui-banner.js';
import { errorMessage, exitWithError } from '../utils/fn-util-error.js';
import { IDE_CONFIG, IDE_TARGETS, setupIDE, type IDETarget } from '../utils/fn-util-ide-setup.js';
import { isInteractive } from '../utils/fn-util-terminal.js';

type SetupOptions = Partial<Record<IDETarget | 'all', boolean>>;

export const setupCommand = new Command('setup')
    .description('Set up FlareNet context in your IDE so your AI stays deployment-aware')
    .argument('[path]', 'Path to your project', '.')
    .option('--all', 'Set up all supported IDEs')
    .option('--cursor', 'Set up Cursor')
    .option('--claude', 'Set up Claude Code')
    .option('--copilot', 'Set up GitHub Copilot')
    .option('--windsurf', 'Set up Windsurf')
    .action(runSetup);

async function runSetup(projectPath: string, options: SetupOptions): Promise<void> {
    const resolvedPath = path.resolve(projectPath);
    if (!(await fs.pathExists(path.join(resolvedPath, 'package.json')))) {
        exitWithError('Setup failed', `No package.json found in ${resolvedPath}`);
    }

    showBanner();
    p.intro(pc.dim(`Setting up IDE integration for ${pc.cyan(resolvedPath)}`));

    const targets = await chooseTargets(options);
    if (!targets) {
        p.outro(pc.dim('Cancelled.'));
        return;
    }

    for (const ide of targets) {
        await setupTarget(resolvedPath, ide);
    }

    p.outro('Your AI tools now have the FlareNet rules.');
}

// Returns null when the user cancels the prompt.
async function chooseTargets(options: SetupOptions): Promise<IDETarget[] | null> {
    const selected = IDE_TARGETS.filter((ide) => options[ide]);
    if (options.all) return IDE_TARGETS;
    if (selected.length > 0) return selected;
    if (!isInteractive()) {
        return exitWithError(
            'No IDE chosen',
            'Pass --all, or one of --cursor, --claude, --copilot, --windsurf.',
        );
    }

    const choice = await p.multiselect({
        message: 'Which IDEs should be set up with FlareNet context?',
        options: IDE_TARGETS.map((ide) => ({
            value: ide,
            label: IDE_CONFIG[ide].label,
            hint: IDE_CONFIG[ide].file,
        })),
        required: true,
    });
    return p.isCancel(choice) ? null : choice;
}

async function setupTarget(projectPath: string, ide: IDETarget): Promise<void> {
    const { label, file } = IDE_CONFIG[ide];

    try {
        await setupIDE(projectPath, ide);
        p.log.success(`${label}: ${file}`);
    } catch (error) {
        p.log.error(`${label}: ${errorMessage(error)}`);
    }
}
