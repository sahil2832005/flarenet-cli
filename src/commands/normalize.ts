import { Command } from 'commander';
import * as p from '@clack/prompts';
import pc from 'picocolors';
import path from 'node:path';
import fs from 'node:fs';
import ora from 'ora';
import { runAnalyzers } from '../analyzers/index.js';
import { showBanner } from '../ui/banner.js';
import { showResults } from '../ui/results.js';
import { detectAvailableProviders, type ProviderName } from '../agent/providers/index.js';
import { runAgent } from '../agent/index.js';
import { setupIDE, type IDETarget } from '../generator/ide-setup.js';

export const normalizeCommand = new Command('normalize')
  .description('Analyze and normalize your codebase for FlarNet deployment')
  .argument('[path]', 'Path to your project (defaults to current directory)', '.')
  .option('--model <model>', 'AI model to use: claude, gemini, openai')
  .option('--skip-agent', 'Only analyze — do not run the AI agent')
  .option('--watch', 'Re-analyze on file changes (use with IDE AI making edits)')
  .action(async (projectPath: string, options: { model?: string; skipAgent?: boolean; watch?: boolean }) => {
    const resolvedPath = path.resolve(projectPath);
    const isInteractive = process.stdout.isTTY && process.stdin.isTTY;

    showBanner();
    p.intro(pc.dim(`Analyzing ${pc.cyan(resolvedPath)}`));

    // --- Analyze ---
    const spinner = ora('Scanning codebase...').start();
    let result;
    try {
      result = await runAnalyzers(resolvedPath);
      spinner.stop();
    } catch (err) {
      spinner.stop();
      p.log.error(`Failed to analyze: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    }

    showResults(result);

    if (result.issues.length === 0) {
      p.outro(pc.green('✓ Codebase is already FlarNet-ready. Upload when ready.'));
      return;
    }

    if (options.skipAgent) {
      if (options.watch) {
        await watchMode(resolvedPath);
        return;
      }
      p.outro(pc.dim('Analysis complete. Run without --skip-agent to fix issues.'));
      return;
    }

    if (options.watch && result.issues.length > 0) {
      p.log.warn('Watch mode active — agent disabled. Use your IDE AI to make edits; re-analysis runs on each save.');
      await watchMode(resolvedPath);
      return;
    }

    // --- Pick provider ---
    let providerName = options.model as ProviderName | undefined;

    if (!providerName) {
      const available = detectAvailableProviders();

      if (available.length === 0) {
        p.log.error(
          'No AI provider API key found.\n' +
          'Set one of: ANTHROPIC_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY'
        );
        process.exit(1);
      }

      if (available.length === 1) {
        providerName = available[0];
        p.log.info(`Using ${pc.cyan(providerName)} (detected from environment)`);
      } else if (isInteractive) {
        const choice = await p.select({
          message: 'Which AI model should fix the issues?',
          options: available.map(name => ({ value: name, label: name })),
        });
        if (p.isCancel(choice)) { p.outro(pc.dim('Cancelled.')); return; }
        providerName = choice as ProviderName;
      } else {
        // Non-interactive with multiple providers — pick first one
        providerName = available[0];
        p.log.info(`Using ${pc.cyan(providerName)} (first available provider)`);
      }
    }

    // --- Run agent ---
    try {
      await runAgent(resolvedPath, result, providerName);
    } catch (err) {
      p.log.error(`Agent failed: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    }

    // --- Offer IDE setup ---
    if (isInteractive) {
      const ideChoice = await p.multiselect({
        message: 'Set up IDE integration so your AI stays FlarNet-aware? (optional)',
        options: [
          { value: 'cursor',   label: 'Cursor',          hint: '.cursor/rules/flarenet.mdc' },
          { value: 'claude',   label: 'Claude Code',     hint: 'CLAUDE.md' },
          { value: 'copilot',  label: 'GitHub Copilot',  hint: '.github/copilot-instructions.md' },
          { value: 'windsurf', label: 'Windsurf',        hint: '.windsurfrules' },
        ],
        required: false,
      });

      if (!p.isCancel(ideChoice) && (ideChoice as IDETarget[]).length > 0) {
        for (const ide of ideChoice as IDETarget[]) {
          await setupIDE(resolvedPath, ide);
          p.log.success(`${ide} → configured`);
        }
      }
    }

    p.outro(pc.green('✓ Ready to upload to FlarNet'));
  });

const DEBOUNCE_MS = 400;

async function watchMode(projectPath: string): Promise<void> {
  console.log('');
  console.log(`  ${pc.cyan('◆ Watch mode')}  ${pc.dim('— re-analyzing on file changes. Ctrl+C to exit.')}`);
  console.log('');

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let running = false;

  const reanalyze = async () => {
    if (running) return;
    running = true;

    process.stdout.write('\x1Bc'); // clear terminal
    console.log(`  ${pc.cyan('◆ Watch mode')}  ${pc.dim('re-analyzing...')}\n`);

    try {
      const result = await runAnalyzers(projectPath);
      showResults(result);

      if (result.issues.length === 0) {
        console.log('');
        console.log(`  ${pc.green('✓')} ${pc.bold('All issues resolved — ready to upload to FlarNet')}`);
        process.exit(0);
      }
    } catch {
      // Silently skip on transient read errors during file writes
    } finally {
      running = false;
    }
  };

  const IGNORE = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.flarenet']);

  const watcher = fs.watch(projectPath, { recursive: true }, (_event, filename) => {
    if (!filename) return;
    const top = filename.split(/[/\\]/)[0];
    if (top && IGNORE.has(top)) return;
    if (filename.endsWith('.map')) return;

    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(reanalyze, DEBOUNCE_MS);
  });

  process.once('SIGTERM', () => { watcher.close(); process.exit(0); });

  // Run once immediately
  await reanalyze();

  // Keep process alive
  await new Promise<void>(() => {});
}
