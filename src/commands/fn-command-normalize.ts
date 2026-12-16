import * as p from '@clack/prompts';
import { Command } from 'commander';
import path from 'node:path';
import pc from 'picocolors';
import { runAgent } from '../agent/index.js';
import { detectAvailableProviders } from '../agent/providers/index.js';
import type { ProviderName } from '../types/fn-type-provider.js';
import type { ScanResult } from '../types/fn-type-scan.js';
import { showBanner } from '../ui/fn-ui-banner.js';
import { showResults } from '../ui/fn-ui-results.js';
import { exitWithError } from '../utils/fn-util-error.js';
import { IDE_CONFIG, IDE_TARGETS, setupIDE } from '../utils/fn-util-ide-setup.js';
import { isInteractive } from '../utils/fn-util-terminal.js';
import { scanOrExit } from './fn-command-scan.js';

interface NormalizeOptions {
    model?: ProviderName;
}

export const normalizeCommand = new Command('normalize')
    .description('Fix a project with an AI agent so that it follows the FlareNet standard')
    .argument('[path]', 'Path to your project (defaults to current directory)', '.')
    .option('--model <model>', 'AI model to use: claude, gemini, openai')
    .action(runNormalize);

async function runNormalize(projectPath: string, options: NormalizeOptions): Promise<void> {
    const resolvedPath = path.resolve(projectPath);

    showBanner();
    const result = await scanOrExit(resolvedPath);
    showResults(result);

    if (result.issues.length === 0) {
        p.outro(pc.green('Nothing to fix.'));
        return;
    }
    if (result.unsupported.length > 0) {
        p.outro(pc.red('The agent cannot fix this, because FlareNet does not host it yet.'));
        return;
    }

    const providerName = options.model ?? (await chooseProvider());
    if (!providerName) {
        p.outro(pc.dim('Cancelled.'));
        return;
    }

    const completed = await fixIssues(resolvedPath, result, providerName);
    if (!completed) {
        p.outro(pc.yellow('The agent stopped early. Run the command again to continue.'));
        return;
    }

    if (isInteractive()) await offerIdeSetup(resolvedPath);
    p.outro('The agent finished. Run "flarenet scan" to check the result.');
}

async function fixIssues(
    projectPath: string,
    result: ScanResult,
    providerName: ProviderName,
): Promise<boolean> {
    try {
        return await runAgent(projectPath, result, providerName);
    } catch (error) {
        return exitWithError('Agent failed', error);
    }
}

// Returns null when the user cancels the prompt.
async function chooseProvider(): Promise<ProviderName | null> {
    const available = detectAvailableProviders();
    const [first] = available;

    if (!first) {
        return exitWithError(
            'No API key found',
            'Set ANTHROPIC_API_KEY, GEMINI_API_KEY or OPENAI_API_KEY.',
        );
    }
    if (available.length === 1 || !isInteractive()) {
        p.log.info(`Using ${pc.cyan(first)} (detected from environment)`);
        return first;
    }

    const choice = await p.select({
        message: 'Which AI model should fix the issues?',
        options: available.map((name) => ({ value: name, label: name })),
    });
    return p.isCancel(choice) ? null : choice;
}

async function offerIdeSetup(projectPath: string): Promise<void> {
    const choice = await p.multiselect({
        message: 'Set up IDE integration so your AI stays FlareNet-aware? (optional)',
        options: IDE_TARGETS.map((ide) => ({
            value: ide,
            label: IDE_CONFIG[ide].label,
            hint: IDE_CONFIG[ide].file,
        })),
        required: false,
    });
    if (p.isCancel(choice)) return;

    for (const ide of choice) {
        await setupIDE(projectPath, ide);
        p.log.success(`${IDE_CONFIG[ide].label}: ${IDE_CONFIG[ide].file}`);
    }
}
