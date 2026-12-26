import { Command } from 'commander';
import path from 'node:path';
import type { ScanResult } from '../types/fn-type-scan.js';
import { showBanner } from '../ui/fn-ui-banner.js';
import { showResults } from '../ui/fn-ui-results.js';
import { FLARENET_FILE, findConfigBlocker } from '../utils/fn-util-flarenet-file.js';
import { readInProject } from '../utils/fn-util-safe-file.js';
import { pc } from '../utils/fn-util-terminal.js';
import { scanOrExit } from './fn-command-scan.js';

interface VerifyOptions {
    json?: boolean;
}

/** Why a project is not ready to host, or null when it is. Read by the FlareNet server. */
type VerifyReason = 'no-config' | 'invalid-config' | 'not-ready' | null;

/** The result of `flarenet verify`, printed as JSON for CI and the FlareNet server. */
export interface VerifyResult {
    ok: boolean;
    reason: VerifyReason;
    message: string;
    flarenetJson: { exists: boolean; valid: boolean };
    scan: ScanResult | null;
}

const RUN_NORMALIZE = 'Run `flarenet normalize` first, then push.';

export const verifyCommand = new Command('verify')
    .description('Check a project is ready to host: flarenet.json exists and every rule passes')
    .argument('[path]', 'Path to your project', '.')
    .option('--json', 'Print the result as JSON')
    .action(runVerify);

async function runVerify(projectPath: string, options: VerifyOptions): Promise<void> {
    const resolvedPath = path.resolve(projectPath);
    const result = await verifyProject(resolvedPath);

    if (options.json) {
        console.log(JSON.stringify(result, null, 2));
    } else {
        showBanner('verify');
        if (result.scan) showResults(result.scan);
        const label = result.ok ? pc.green('ready') : pc.red('not ready');
        console.log(`\n  ${label}  ${result.message}\n`);
    }

    process.exitCode = result.ok ? 0 : 1;
}

/** Verifies a project the way the server does: flarenet.json must exist, with no Claude Code. */
export async function verifyProject(projectPath: string): Promise<VerifyResult> {
    const raw = await readInProject(projectPath, FLARENET_FILE);
    if (raw === null) {
        return fail('no-config', `No ${FLARENET_FILE} found. ${RUN_NORMALIZE}`, false, false);
    }
    if (!isValidConfig(raw)) {
        return fail(
            'invalid-config',
            `${FLARENET_FILE} is not valid. ${RUN_NORMALIZE}`,
            true,
            false,
        );
    }

    // scanOrExit reads the saved answers from flarenet.json on its own.
    const scan = await scanOrExit(projectPath);
    const blocker = findConfigBlocker(scan);
    return {
        ok: blocker === null,
        reason: blocker === null ? null : 'not-ready',
        message: blocker ?? 'The project is ready to host.',
        flarenetJson: { exists: true, valid: true },
        scan,
    };
}

/** True when the text parses as JSON and looks like a flarenet.json (version 1). */
function isValidConfig(raw: string): boolean {
    try {
        const parsed: unknown = JSON.parse(raw);
        return (
            typeof parsed === 'object' &&
            parsed !== null &&
            (parsed as { version?: unknown }).version === 1
        );
    } catch {
        return false;
    }
}

function fail(
    reason: VerifyReason,
    message: string,
    exists: boolean,
    valid: boolean,
): VerifyResult {
    return { ok: false, reason, message, flarenetJson: { exists, valid }, scan: null };
}
