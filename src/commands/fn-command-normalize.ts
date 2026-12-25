import * as p from '@clack/prompts';
import { Command } from 'commander';
import path from 'node:path';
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
    displayEditRisks,
    displayEnvUpdate,
    displayGitGuard,
    displayInstallRisks,
} from '../ui/fn-ui-agent-display.js';
import { showBanner } from '../ui/fn-ui-banner.js';
import { commandFor } from '../ui/fn-ui-layout.js';
import { askAboutNotes, askQuestions } from '../ui/fn-ui-questions.js';
import { showConfig, showResults } from '../ui/fn-ui-results.js';
import { CLAUDE_FILE, writeClaudeRules } from '../utils/fn-util-claude-md.js';
import { saveAsUtf8 } from '../utils/fn-util-encoding.js';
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
import { isInteractive, pc } from '../utils/fn-util-terminal.js';
import { saveUndo, startUndo } from '../utils/fn-util-undo.js';
import { scanOrExit } from './fn-command-scan.js';

interface NormalizeOptions {
    yes?: boolean;
    allowRiskyEdits?: boolean;
}

interface Session {
    projectPath: string;
    options: NormalizeOptions;
    claudeCode?: ClaudeCodeStatus;
    answers?: Answers;
    agentRan: boolean;
    /** The install command, when new dependencies are not in the lockfile yet. */
    install?: string;
    baseline?: Snapshot;
}

// Claude Code cannot delete, install, see a null character or read a file with secrets, so the
// user handles these issues.
const USER_ISSUES = /^(several-lockfiles|missing-lockfile|migration-null-|secret-file-)/;
// Claude Code keeps the encoding of a file, so the CLI converts it.
const ENCODING_ISSUE = 'migration-encoding';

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
    .option('--allow-risky-edits', 'Continue without a terminal even when the fix adds risky code')
    .action(runNormalize);

async function runNormalize(projectPath: string, options: NormalizeOptions): Promise<void> {
    const session: Session = { projectPath: path.resolve(projectPath), options, agentRan: false };

    showBanner('normalize');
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

    const encoding = first.issues.find(({ id }) => id === ENCODING_ISSUE);
    if (encoding) {
        if (!(await convertFiles(session, encoding))) return;
        first = await scanOrExit(session.projectPath);
    }

    let result = await fixWithAgent(session, first);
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

// Returns null when the run stops.
async function fixWithAgent(session: Session, result: ScanResult): Promise<ScanResult | null> {
    // Answers can block the project, such as no to connecting your own Kafka.
    const blocker = findFixBlocker(result);
    if (blocker) {
        stop(blocker, pc.red);
        return null;
    }
    const missingLockfile = result.issues.find(({ id }) => id === 'missing-lockfile');
    if (missingLockfile) p.log.warn(`No lockfile. ${missingLockfile.fix}`);
    // The app runs with the code of a note, so Claude Code does not change it.
    const issues = result.issues.filter(
        ({ id, severity }) => severity === 'critical' && !USER_ISSUES.test(id),
    );
    if (issues.length === 0) return result;

    if (!(await isClaudeCodeReady(session))) {
        stop(`${missingClaudeCode(session)}. Claude Code fixes the issues. Run flarenet connect.`);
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
    if (run.changes.length > 0) {
        const undo = commandFor('undo', session.projectPath);
        p.log.info(
            `Read the changes with git diff before you run or commit. Put them back with: ${undo}`,
        );
    }
    displayInstallRisks(run);
    displayGitGuard(run.gitReverts);
    displayEditRisks(run.risks);
    if (run.dependenciesChanged) {
        session.install = `${result.config.runtime.packageManager} install`;
        p.log.warn(`package.json changed. Run ${session.install} and commit the lockfile.`);
    }
    // Without a terminal the user cannot see and judge the warning, so the run stops here.
    if (run.risks.length > 0 && !isInteractive() && !session.options.allowRiskyEdits) {
        stop(
            `${FLARENET_FILE} was not written. The fix added code that could be unsafe (see above). ` +
                `Read it with git diff, then re-run with --allow-risky-edits to keep it, or ` +
                `${commandFor('undo', session.projectPath)} to put it back.`,
            pc.red,
        );
        return null;
    }

    // The file must describe the code after the fixes, not before them.
    const fixed = await scanOrExit(session.projectPath, session.answers);
    const update = findEnvUpdate(before, result, fixed);
    if (update) displayEnvUpdate(update);
    showResults(fixed);
    return fixed;
}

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
    return fixWithAgent(session, answered);
}

async function keepOneLockfile(session: Session): Promise<boolean> {
    const { projectPath } = session;
    const lockfiles = findLockfiles(projectPath);
    if (!isInteractive()) {
        const files = [...lockfiles.values()].flat().join(', ');
        stop(`More than one lockfile: ${files}. Keep the one of the package manager that you use.`);
        return false;
    }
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

async function convertFiles(session: Session, { file, files = [file] }: Issue): Promise<boolean> {
    const { projectPath, options } = session;
    const names = files.join(', ');
    if (!options.yes) {
        if (!isInteractive()) {
            stop(`Prisma cannot read ${names}. Save it as UTF-8, or run with --yes.`);
            return false;
        }
        const message = `Save ${names} as UTF-8? Prisma cannot read it now.`;
        if ((await p.confirm({ message })) !== true) {
            p.outro(pc.dim('Cancelled.'));
            return false;
        }
    }
    session.baseline ??= await takeSnapshot(projectPath);
    await startUndo(session.baseline);
    for (const name of files) await saveAsUtf8(projectPath, name);
    await saveUndo(session.baseline);
    p.log.success(`Saved ${names} as UTF-8. The content is the same.`);
    return true;
}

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

// The check sends code to Anthropic, so the user agrees first.
async function confirmReading({ agentRan, options }: Session): Promise<boolean> {
    if (agentRan || options.yes) return true;
    const message = 'Let Claude Code read the code to check your answers?';
    return (await p.confirm({ message })) === true;
}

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
        p.log.info(`Put back the files with: ${commandFor('undo', session.projectPath)}`);
        return exitWithError('Claude Code failed', error);
    }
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
