import { Command } from 'commander';
import path from 'node:path';
import { scanProject } from '../scanner/index.js';
import type { Answers, ScanResult } from '../types/fn-type-scan.js';
import { showBanner } from '../ui/fn-ui-banner.js';
import { showResults } from '../ui/fn-ui-results.js';
import { exitWithError } from '../utils/fn-util-error.js';
import { watchProject } from './fn-command-watch.js';

interface ScanOptions {
    json?: boolean;
    watch?: boolean;
}

export const scanCommand = new Command('scan')
    .description('Check a project against the FlareNet standard, without changing it')
    .argument('[path]', 'Path to your project', '.')
    .option('--json', 'Print the result as JSON')
    .option('--watch', 'Scan again on every file change')
    .action(runScan);

/** Scans a project. Ends the process with an error when the scan fails. */
export async function scanOrExit(projectPath: string, answers?: Answers): Promise<ScanResult> {
    try {
        return await scanProject(projectPath, answers);
    } catch (error) {
        return exitWithError('Scan failed', error);
    }
}

async function runScan(projectPath: string, options: ScanOptions): Promise<void> {
    const resolvedPath = path.resolve(projectPath);
    const result = await scanOrExit(resolvedPath);
    const isBlocked = result.issues.some((issue) => issue.severity === 'critical');

    if (options.json) {
        console.log(JSON.stringify(result, null, 2));
    } else if (options.watch) {
        await watchProject(resolvedPath);
        return;
    } else {
        showBanner();
        showResults(result);
    }

    // CI and scripts can use the exit code.
    const cannotHost = result.unsupported.length > 0 || result.unreadable.length > 0;
    process.exitCode = isBlocked || cannotHost ? 1 : 0;
}
