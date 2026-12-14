import path from 'node:path';
import * as p from '@clack/prompts';
import { Command } from 'commander';
import pc from 'picocolors';
import { runAgent } from '../agent/index.js';
import { detectAvailableProviders } from '../agent/providers/index.js';
import { runAnalyzers } from '../analyzers/index.js';
import type { AnalyzerResult } from '../types/fn-type-analyzer.js';
import type { ProviderName } from '../types/fn-type-provider.js';
import { showBanner } from '../ui/fn-ui-banner.js';
import { showResults } from '../ui/fn-ui-results.js';
import { errorMessage } from '../utils/fn-util-error.js';
import { IDE_CONFIG, IDE_TARGETS, setupIDE } from '../utils/fn-util-ide-setup.js';
import { isInteractive } from '../utils/fn-util-terminal.js';
import { watchProject } from './fn-command-watch.js';

interface NormalizeOptions {
    model?: ProviderName;
    skipAgent?: boolean;
    watch?: boolean;
}

export const normalizeCommand = new Command('normalize')
    .description('Analyze and normalize your codebase for FlareNet deployment')
    .argument('[path]', 'Path to your project (defaults to current directory)', '.')
    .option('--model <model>', 'AI model to use: claude, gemini, openai')
    .option('--skip-agent', 'Only analyze, without the AI agent')
    .option('--watch', 'Re-analyze on file changes (use with IDE AI making edits)')
    .action(runNormalize);

async function runNormalize(projectPath: string, options: NormalizeOptions): Promise<void> {
    const resolvedPath = path.resolve(projectPath);

    showBanner();
    p.intro(pc.dim(`Analyzing ${pc.cyan(resolvedPath)}`));

    const result = await analyze(resolvedPath);
    showResults(result);

    if (result.issues.length === 0) {
        p.outro(pc.green('The project is ready for FlareNet.'));
        return;
    }
    if (options.watch) {
        if (!options.skipAgent) p.log.warn('Watch mode does not run the agent.');
        await watchProject(resolvedPath);
        return;
    }
    if (options.skipAgent) {
        p.outro(pc.dim('Analysis complete. Run without --skip-agent to fix issues.'));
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
    p.outro('The agent finished. Run with --skip-agent to check the result.');
}

async function analyze(projectPath: string): Promise<AnalyzerResult> {
    try {
        return await runAnalyzers(projectPath);
    } catch (error) {
        return exitWithError(`Failed to analyze: ${errorMessage(error)}`);
    }
}

async function fixIssues(
    projectPath: string,
    result: AnalyzerResult,
    providerName: ProviderName,
): Promise<boolean> {
    try {
        return await runAgent(projectPath, result, providerName);
    } catch (error) {
        return exitWithError(`Agent failed: ${errorMessage(error)}`);
    }
}

// Returns null when the user cancels the prompt.
async function chooseProvider(): Promise<ProviderName | null> {
    const available = detectAvailableProviders();
    const [first] = available;

    if (!first) {
        return exitWithError(
            'No AI provider API key found.\n' +
                'Set one of: ANTHROPIC_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY',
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

function exitWithError(message: string): never {
    p.log.error(message);
    process.exit(1);
}
