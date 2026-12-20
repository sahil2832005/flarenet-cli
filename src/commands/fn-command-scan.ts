import * as p from '@clack/prompts';
import { Command } from 'commander';
import path from 'node:path';
import { scanWithLimit } from '../scanner/fn-scanner-limit.js';
import type { Answers, ScanResult } from '../types/fn-type-scan.js';
import { showBanner } from '../ui/fn-ui-banner.js';
import { showNextCommand, showResults } from '../ui/fn-ui-results.js';
import { exitWithError } from '../utils/fn-util-error.js';
import { isInteractive } from '../utils/fn-util-terminal.js';
import { watchProject } from './fn-command-watch.js';

interface ScanOptions {
    json?: boolean;
    watch?: boolean;
}

export const scanCommand = new Command('scan')
    .description('Check a project against the FlareNet rules. Changes nothing')
    .argument('[path]', 'Path to your project', '.')
    .option('--json', 'Print the result as JSON')
    .option('--watch', 'Scan again on every file change')
    .action(runScan);

/** Scans a project. Ends the process with an error when the scan fails. */
export async function scanOrExit(projectPath: string, answers?: Answers): Promise<ScanResult> {
    const progress = isInteractive() ? p.spinner() : null;
    progress?.start('Scanning the project');
    try {
        const result = await scanWithLimit(projectPath, answers);
        progress?.stop('Project scanned');
        return result;
    } catch (error) {
        progress?.stop('Scan stopped', 1);
        return exitWithError('Scan failed', error);
    }
}

async function runScan(projectPath: string, options: ScanOptions): Promise<void> {
    const resolvedPath = path.resolve(projectPath);
    if (!options.json) showBanner('scan');
    const result = await scanOrExit(resolvedPath);
    const isBlocked = result.issues.some((issue) => issue.severity === 'critical');

    if (options.json) {
        console.log(JSON.stringify(result, null, 2));
    } else if (options.watch) {
        await watchProject(resolvedPath);
        return;
    } else {
        showResults(result);
        showNextCommand(result, resolvedPath);
        console.log();
    }

    const cannotHost = result.unsupported.length > 0 || result.unreadable.length > 0;
    process.exitCode = isBlocked || cannotHost ? 1 : 0;
}
