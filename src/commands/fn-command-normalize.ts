import * as p from '@clack/prompts';
import { Command } from 'commander';
import path from 'node:path';
import pc from 'picocolors';
import { runAgent } from '../agent/index.js';
import { detectAvailableProviders } from '../agent/providers/index.js';
import type { ProviderName } from '../types/fn-type-provider.js';
import type { Answers, Issue, ScanResult } from '../types/fn-type-scan.js';
import { showBanner } from '../ui/fn-ui-banner.js';
import { askQuestions } from '../ui/fn-ui-questions.js';
import { showConfig, showResults } from '../ui/fn-ui-results.js';
import { exitWithError } from '../utils/fn-util-error.js';
import {
    FLARENET_FILE,
    findConfigBlocker,
    writeFlarenetFile,
    type WriteOutcome,
} from '../utils/fn-util-flarenet-file.js';
import { IDE_CONFIG, IDE_TARGETS, setupIDE } from '../utils/fn-util-ide-setup.js';
import { isInteractive } from '../utils/fn-util-terminal.js';
import { scanOrExit } from './fn-command-scan.js';

interface NormalizeOptions {
    model?: ProviderName;
    yes?: boolean;
}

// The state of one run of the command.
interface Session {
    projectPath: string;
    options: NormalizeOptions;
    provider?: ProviderName;
    answers?: Answers;
    agentRan: boolean;
}

// New answers can lead to new questions, such as which variable holds a new service URL.
const MAX_QUESTION_ROUNDS = 2;

const WRITE_MESSAGES: Record<WriteOutcome, string> = {
    created: `Created ${FLARENET_FILE}. Commit it and push.`,
    updated: `Updated ${FLARENET_FILE}. Commit it and push.`,
    unchanged: `${FLARENET_FILE} is up to date.`,
};

export const normalizeCommand = new Command('normalize')
    .description('Fix a project with an AI agent, then write flarenet.json')
    .argument('[path]', 'Path to your project (defaults to current directory)', '.')
    .option('--model <model>', 'AI model to use: claude, gemini, openai')
    .option('-y, --yes', `Write ${FLARENET_FILE} without asking`)
    .action(runNormalize);

async function runNormalize(projectPath: string, options: NormalizeOptions): Promise<void> {
    const session: Session = { projectPath: path.resolve(projectPath), options, agentRan: false };

    showBanner();
    const first = await scanOrExit(session.projectPath);
    showResults(first);

    let result = await fixWithAgent(session, first, first.issues);
    for (let round = 0; result && result.questions.length > 0; round++) {
        if (round === MAX_QUESTION_ROUNDS) break;
        result = await answerQuestions(session, result);
    }
    if (!result) return;

    const blocker = findConfigBlocker(result);
    if (blocker) {
        stop(`${FLARENET_FILE} was not written. ${blocker}`);
        return;
    }
    showConfig(result.config);
    if (!(await confirmWrite(options))) return;

    const outcome = await writeConfig(session.projectPath, result);
    if (session.agentRan && isInteractive()) await offerIdeSetup(session.projectPath);
    p.outro(pc.green(WRITE_MESSAGES[outcome]));
}

// Lets the agent fix the given issues, then scans again. Returns null when the run stops.
async function fixWithAgent(
    session: Session,
    result: ScanResult,
    issues: Issue[],
): Promise<ScanResult | null> {
    if (result.unsupported.length > 0) {
        stop('The agent cannot fix this, because FlareNet does not host it yet.', pc.red);
        return null;
    }
    if (issues.length === 0) return result;

    session.provider ??= session.options.model ?? (await chooseProvider()) ?? undefined;
    if (!session.provider) {
        p.outro(pc.dim('Cancelled.'));
        return null;
    }
    if (!(await fixIssues(session.projectPath, { ...result, issues }, session.provider))) {
        stop('The agent stopped early. Run the command again to continue.');
        return null;
    }
    session.agentRan = true;

    // The file must describe the code after the fixes, not before them.
    const fixed = await scanOrExit(session.projectPath, session.answers);
    showResults(fixed);
    return fixed;
}

// Asks the open questions, scans again with the answers, and fixes what the answers show.
async function answerQuestions(session: Session, result: ScanResult): Promise<ScanResult | null> {
    if (!isInteractive()) {
        stop(`Run the command in a terminal to answer the questions. ${findConfigBlocker(result)}`);
        return null;
    }
    const answers = await askQuestions(result.questions);
    if (!answers) {
        p.outro(pc.dim('Cancelled.'));
        return null;
    }
    session.answers = { ...result.config.answers, ...answers };

    const answered = await scanOrExit(session.projectPath, session.answers);
    showResults(answered);
    // Only critical issues, because the agent already tried the scaling ones.
    const critical = answered.issues.filter(({ severity }) => severity === 'critical');
    return fixWithAgent(session, answered, critical);
}

async function confirmWrite({ yes }: NormalizeOptions): Promise<boolean> {
    if (yes) return true;
    if (!isInteractive()) {
        stop(`Run the command with --yes to write ${FLARENET_FILE} without a terminal.`);
        return false;
    }
    const confirmed = await p.confirm({ message: `Write ${FLARENET_FILE}?` });
    if (confirmed === true) return true;
    p.outro(pc.dim(`${FLARENET_FILE} was not written.`));
    return false;
}

// Ends the run with a message and exit code 1, for scripts and CI.
function stop(message: string, color: (text: string) => string = pc.yellow): void {
    p.outro(color(message));
    process.exitCode = 1;
}

async function writeConfig(projectPath: string, result: ScanResult): Promise<WriteOutcome> {
    try {
        return await writeFlarenetFile(projectPath, result.config);
    } catch (error) {
        return exitWithError(`Could not write ${FLARENET_FILE}`, error);
    }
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
