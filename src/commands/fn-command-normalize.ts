import * as p from '@clack/prompts';
import { Command } from 'commander';
import path from 'node:path';
import pc from 'picocolors';
import {
    accountOf,
    checkClaudeCode,
    dataNoticeOf,
    isPersonalPlan,
    type ClaudeCodeStatus,
} from '../agent/fn-agent-claude-code.js';
import { reviewAnswers } from '../agent/fn-agent-review.js';
import { runAgent, type AgentRun } from '../agent/index.js';
import type { Answers, Issue, ScanResult } from '../types/fn-type-scan.js';
import {
    displayChanges,
    displayEnvUpdate,
    displayInstallRisks,
} from '../ui/fn-ui-agent-display.js';
import { showBanner } from '../ui/fn-ui-banner.js';
import { askAboutNotes, askQuestions } from '../ui/fn-ui-questions.js';
import { showConfig, showResults } from '../ui/fn-ui-results.js';
import { CLAUDE_FILE, writeClaudeRules } from '../utils/fn-util-claude-md.js';
import { findEnvUpdate } from '../utils/fn-util-env-files.js';
import { errorMessage, exitWithError } from '../utils/fn-util-error.js';
import { hasUncommittedChanges } from '../utils/fn-util-git.js';
import {
    FLARENET_FILE,
    findConfigBlocker,
    findFixBlocker,
    writeFlarenetFile,
    type WriteOutcome,
} from '../utils/fn-util-flarenet-file.js';
import { findLockfiles, keepManager, namedManager } from '../utils/fn-util-lockfiles.js';
import { takeSnapshot, type Snapshot } from '../utils/fn-util-snapshot.js';
import { isInteractive } from '../utils/fn-util-terminal.js';
import { saveUndo, startUndo } from '../utils/fn-util-undo.js';
import { scanOrExit } from './fn-command-scan.js';

interface NormalizeOptions {
    yes?: boolean;
}

// The state of one run of the command.
interface Session {
    projectPath: string;
    options: NormalizeOptions;
    /** Checked once, when Claude Code is first needed. */
    claudeCode?: ClaudeCodeStatus;
    answers?: Answers;
    agentRan: boolean;
    /** The install command, when new dependencies are not in the lockfile yet. */
    install?: string;
    /** The files before the first change of the run, for flarenet undo. */
    baseline?: Snapshot;
}

// Claude Code cannot delete or install, so the CLI handles the lockfiles with the user.
const LOCKFILE_ISSUES = new Set(['several-lockfiles', 'missing-lockfile']);

// New answers can lead to new questions, such as which variable holds a new service URL.
const MAX_QUESTION_ROUNDS = 2;

const WRITE_MESSAGES: Record<WriteOutcome, string> = {
    created: `Created ${FLARENET_FILE}. Commit it and push.`,
    updated: `Updated ${FLARENET_FILE}. Commit it and push.`,
    unchanged: `${FLARENET_FILE} is up to date.`,
};

export const normalizeCommand = new Command('normalize')
    .description('Fix a project with Claude Code, then write flarenet.json')
    .argument('[path]', 'Path to your project', '.')
    .option('-y, --yes', `Let Claude Code edit files and write ${FLARENET_FILE} without asking`)
    .action(runNormalize);

async function runNormalize(projectPath: string, options: NormalizeOptions): Promise<void> {
    const session: Session = { projectPath: path.resolve(projectPath), options, agentRan: false };

    showBanner();
    let first = await scanOrExit(session.projectPath);
    showResults(first);
    // Stops before the lockfile step, so a project that no fix can help stays as it was.
    const fixBlocker = findFixBlocker(first);
    if (fixBlocker) {
        stop(`${fixBlocker} No file was changed.`, pc.red);
        return;
    }
    if (first.issues.some(({ id }) => id === 'several-lockfiles')) {
        if (!(await keepOneLockfile(session))) return;
        first = await scanOrExit(session.projectPath);
    }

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
    // Undo then also takes back flarenet.json, which describes the changed code.
    if (session.baseline) await saveUndo(session.baseline);
    if (session.agentRan && isInteractive() && (await offerClaudeRules(session.projectPath))) {
        if (session.baseline) await saveUndo(session.baseline);
    }
    const install = session.install ? ` First run ${session.install}, to update the lockfile.` : '';
    p.outro(pc.green(WRITE_MESSAGES[outcome] + install));
}

// Lets Claude Code fix the given issues, then scans again. Returns null when the run stops.
async function fixWithAgent(
    session: Session,
    result: ScanResult,
    issues: Issue[],
): Promise<ScanResult | null> {
    // Answers can block the project, such as no to connecting your own Kafka.
    const blocker = findFixBlocker(result);
    if (blocker) {
        stop(blocker, pc.red);
        return null;
    }
    const missingLockfile = issues.find(({ id }) => id === 'missing-lockfile');
    if (missingLockfile) p.log.warn(`No lockfile. ${missingLockfile.fix}`);
    issues = issues.filter(({ id }) => !LOCKFILE_ISSUES.has(id));
    if (issues.length === 0) return result;

    // Scaling issues do not stop hosting, so the run goes on without Claude Code.
    const onlyScaling = issues.every(({ severity }) => severity === 'scaling');
    if (!(await isClaudeCodeReady(session))) {
        const missing = missingClaudeCode(session);
        if (onlyScaling) {
            p.log.info(`${missing}, so the scaling issues stay. The app runs as a single copy.`);
            return result;
        }
        stop(`${missing}. Claude Code fixes the issues. Run flarenet connect.`);
        return null;
    }
    if (!(await confirmEdits(session))) return null;

    const before = await takeSnapshot(session.projectPath);
    session.baseline ??= before;
    await startUndo(session.baseline);
    const run = await fixIssues(session, { ...result, issues }, before);
    session.agentRan = true;
    displayChanges(run.changes, run.reverted);
    await saveUndo(session.baseline);
    p.log.info(`Put back every file of this run with: ${undoCommandFor(session.projectPath)}`);
    displayInstallRisks(run);
    if (run.dependenciesChanged) {
        session.install = `${result.config.runtime.packageManager} install`;
        p.log.warn(`package.json changed. Run ${session.install} and commit the lockfile.`);
    }

    // The file must describe the code after the fixes, not before them.
    const fixed = await scanOrExit(session.projectPath, session.answers);
    const update = findEnvUpdate(before, result, fixed);
    if (update) displayEnvUpdate(update);
    showResults(fixed);
    return fixed;
}

// Asks the open questions, scans again with the answers, and fixes what the answers show.
async function answerQuestions(session: Session, result: ScanResult): Promise<ScanResult | null> {
    if (!isInteractive()) {
        stop(`Run the command in a terminal to answer the questions. ${findConfigBlocker(result)}`);
        return null;
    }
    const given = await askQuestions(result.questions);
    const answers = given && (await reviewWithAgent(session, result, given));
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

// Asks which package manager the project uses. The CLI deletes the lockfiles of the others.
async function keepOneLockfile(session: Session): Promise<boolean> {
    const { projectPath } = session;
    const lockfiles = findLockfiles(projectPath);
    if (!isInteractive()) {
        const files = [...lockfiles.values()].flat().join(', ');
        stop(`More than one lockfile: ${files}. Keep the one of the package manager that you use.`);
        return false;
    }
    // "packageManager" in package.json tells which one the project was set up with.
    const named = namedManager(projectPath);
    const keep = await p.select({
        message: 'Which package manager does the project use? The other lockfiles are deleted.',
        initialValue: named && lockfiles.has(named) ? named : undefined,
        options: [...lockfiles].map(([manager, files]) => ({
            value: manager,
            label: manager,
            hint: [files.join(', '), manager === named && 'named in package.json']
                .filter(Boolean)
                .join(', '),
        })),
    });
    if (p.isCancel(keep)) {
        p.outro(pc.dim('Cancelled. No file was changed.'));
        return false;
    }
    session.baseline ??= await takeSnapshot(projectPath);
    await startUndo(session.baseline);
    const changed = await keepManager(projectPath, keep);
    await saveUndo(session.baseline);
    p.log.success(`Changed ${changed.join(', ')}. Commit the change.`);
    return true;
}

// A wrong answer breaks hosting, so Claude Code checks the answers against the code.
async function reviewWithAgent(session: Session, result: ScanResult, answers: Answers) {
    if (!(await isClaudeCodeReady(session))) {
        p.log.warn(`${missingClaudeCode(session)}, so the answers are not checked.`);
        return answers;
    }
    if (!(await confirmReading(session))) return answers;
    const review = { projectName: result.projectName, questions: result.questions, answers };
    try {
        const notes = await reviewAnswers(session.projectPath, review);
        if (notes.length > 0) return askAboutNotes(notes, answers);
        p.log.success('Claude Code: the answers fit the code.');
    } catch (error) {
        p.log.warn(`The check failed, so your answers are kept. ${errorMessage(error)}`);
    }
    return answers;
}

async function isClaudeCodeReady(session: Session): Promise<boolean> {
    if (!session.claudeCode) {
        session.claudeCode = await checkClaudeCode();
        if (session.claudeCode.loggedIn) showAccount(session.claudeCode);
    }
    return session.claudeCode.loggedIn;
}

// Shown before the first question about Claude Code, so that the user agrees to all of it.
function showAccount(status: ClaudeCodeStatus): void {
    p.log.info(`Claude Code runs on ${accountOf(status)}.\n${dataNoticeOf(status)}`);
    if (!isInteractive() && isPersonalPlan(status)) {
        p.log.warn('Your plan is for your own use. For CI, use an Anthropic API key.');
    }
}

function missingClaudeCode({ claudeCode }: Session): string {
    if (claudeCode?.outdated) return 'Claude Code is too old';
    return claudeCode?.command
        ? 'You are not signed in to Claude Code'
        : 'Claude Code is not installed';
}

// The check sends code to Anthropic, so the user agrees first. An earlier yes covers it.
async function confirmReading({ agentRan, options }: Session): Promise<boolean> {
    if (agentRan || options.yes) return true;
    const message = 'Let Claude Code read the code to check your answers?';
    return (await p.confirm({ message })) === true;
}

// Claude Code edits the files of the user, so the user agrees first.
async function confirmEdits(session: Session): Promise<boolean> {
    if (session.agentRan) return true;
    // flarenet undo works without git, but git diff shows the edits best on a clean tree.
    if (await hasUncommittedChanges(session.projectPath)) {
        p.log.warn('The repository has uncommitted changes. Commit them first.');
    }

    if (session.options.yes) return true;
    if (!isInteractive()) {
        stop('Run the command in a terminal, or with --yes, to let Claude Code edit files.');
        return false;
    }
    const confirmed = await p.confirm({ message: 'Let Claude Code edit files to fix the issues?' });
    if (confirmed === true) return true;
    // The lockfile step can have changed files already.
    p.outro(pc.dim(session.baseline ? 'Cancelled.' : 'Cancelled. No file was changed.'));
    return false;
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
    session: Session,
    result: ScanResult,
    before: Snapshot,
): Promise<AgentRun> {
    try {
        return await runAgent(result, before);
    } catch (error) {
        // A failed run can have changed files already, so undo must still know them.
        if (session.baseline) await saveUndo(session.baseline);
        p.log.info(`Put back the files with: ${undoCommandFor(session.projectPath)}`);
        return exitWithError('Claude Code failed', error);
    }
}

// The undo command for the project, with its path when it is not the current folder.
function undoCommandFor(projectPath: string): string {
    const relative = path.relative(process.cwd(), projectPath);
    if (!relative) return 'flarenet undo';
    return `flarenet undo ${relative.includes(' ') ? `"${relative}"` : relative}`;
}

async function offerClaudeRules(projectPath: string): Promise<boolean> {
    const answer = await p.confirm({
        message: `Add the FlareNet rules to ${CLAUDE_FILE}, so that Claude Code keeps to them?`,
        initialValue: false,
    });
    if (answer !== true) return false;
    await writeClaudeRules(projectPath);
    p.log.success(`Updated ${CLAUDE_FILE}.`);
    return true;
}
