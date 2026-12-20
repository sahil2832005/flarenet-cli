import { isSql, SERVICE_NAMES } from '../detectors/fn-detector-services.js';
import type { FlarenetConfig, Issue, ScanResult, ServiceType } from '../types/fn-type-scan.js';
import { pc } from '../utils/fn-util-terminal.js';
import { commandFor, countOf, printDivider, printHeading, printRow } from './fn-ui-layout.js';

const MAX_PLACES = 3;

/** Prints what the project needs, the state of each rule and the open questions. */
export function showResults(result: ScanResult): void {
    const { projectName, framework, passed, issues, questions, unsupported, unreadable } = result;

    printHeading('Project');
    printRow(pc.cyan, 'name', projectName);
    printRow(pc.cyan, 'framework', framework);
    showNeeds(result.config);
    showConnections(result.config);

    printHeading('Rules');
    for (const message of passed) printRow(pc.green, 'pass', message);
    for (const issue of issues.filter(isCritical)) showIssue(issue);

    showNotes(issues.filter((issue) => !isCritical(issue)));

    if (questions.length > 0) printHeading('Questions');
    for (const { message, options } of questions) {
        printRow(pc.cyan, 'question', `${message} ${pc.dim(`(${options.join(', ')})`)}`);
    }

    if (unreadable.length > 0) printHeading('Could not read');
    for (const { file, line, reason } of unreadable) {
        printRow(pc.red, 'syntax', `${line ? `${file}:${line}` : file} ${pc.dim(reason)}`);
    }

    if (unsupported.length > 0) printHeading('Not supported yet');
    for (const name of unsupported) printRow(pc.red, 'blocked', name);

    console.log();
    printDivider();
    printRow(pc.bold, 'Result', countResults(result));
    printRow(pc.bold, 'Status', summarize(result));
}

/** Prints the command to run after a scan. Nothing when the user must change the code first. */
export function showNextCommand(result: ScanResult, projectPath: string): void {
    if (result.unreadable.length > 0 || result.unsupported.length > 0) return;
    const fixes = result.issues.some(isCritical)
        ? 'Fixes the issues with Claude Code, then writes'
        : 'Writes';
    printRow(pc.bold, 'Next', pc.cyan(commandFor('normalize', projectPath)));
    printRow(pc.bold, '', pc.dim(`${fixes} flarenet.json.`));
}

/** Prints what flarenet.json tells FlareNet to create and run. */
export function showConfig(config: FlarenetConfig): void {
    const { runtime, commands, health } = config;
    printHeading('flarenet.json');
    printRow(pc.cyan, 'node', `${runtime.node} (${runtime.packageManager})`);
    for (const [name, command] of Object.entries(commands)) printRow(pc.cyan, name, command);
    printRow(pc.cyan, 'health', health);
    showNeeds(config);
    showConnections(config);
    console.log();
}

function showNeeds({ needs, commands }: FlarenetConfig): void {
    const types = Object.keys(needs) as ServiceType[];
    const rowOf = (type: ServiceType) =>
        `${SERVICE_NAMES[type]} ${pc.dim(`found in ${needs[type]?.evidence}`)}`;

    printHeading('Your app needs');
    const databases = types.filter((type) => type !== 'redis');
    if (databases.length === 0) printRow(pc.cyan, 'database', 'none');
    for (const type of databases) printRow(pc.cyan, 'database', rowOf(type));
    if (needs.redis) printRow(pc.cyan, 'cache', rowOf('redis'));
    if (databases.some(isSql)) {
        printRow(pc.cyan, 'tables', commands.migrate ?? pc.yellow('no migration command yet'));
    }
}

function showConnections({ needs, env }: FlarenetConfig): void {
    const services = Object.values(needs).map((need) => need.env);
    const namesOf = (source: 'generated' | 'user', isOptional = false) =>
        Object.entries(env)
            .filter(([, { from, optional }]) => from === source && Boolean(optional) === isOptional)
            .map(([name]) => name)
            .join(', ');

    printHeading('Connections');
    printRow(pc.cyan, 'FlareNet', services.join(', ') || 'none');
    printRow(pc.cyan, 'generated', namesOf('generated') || 'none');
    printRow(pc.cyan, 'from you', namesOf('user') || 'none');
    const optional = namesOf('user', true);
    if (optional) printRow(pc.cyan, 'optional', pc.dim(optional));
}

function showIssue(issue: Issue): void {
    printRow(pc.red, issue.severity, `Rule ${issue.rule}: ${issue.title}`);
    printRow(pc.dim, '', pc.dim(placeOf(issue)));
    printRow(pc.dim, '', pc.dim(`Fix: ${issue.fix}`));
}

function showNotes(notes: Issue[]): void {
    if (notes.length === 0) return;
    printHeading('Notes');
    for (const title of new Set(notes.map((note) => note.title))) {
        const places = notes.filter((note) => note.title === title).map(placeOf);
        const more = places.length > MAX_PLACES ? ` and ${places.length - MAX_PLACES} more` : '';
        printRow(pc.yellow, 'note', title);
        printRow(pc.dim, '', pc.dim(places.slice(0, MAX_PLACES).join(', ') + more));
    }
    const advice =
        'This works on FlareNet. Change it before you run more than one copy of the app.';
    printRow(pc.dim, '', advice);
}

function isCritical({ severity }: Issue): boolean {
    return severity === 'critical';
}

function placeOf({ file, line }: Issue): string {
    return line ? `${file}:${line}` : file;
}

function countResults({ passed, issues, questions, unsupported, unreadable }: ScanResult): string {
    const critical = issues.filter(isCritical).length;
    const notes = issues.length - critical;
    const counts: Array<[count: number, text: string, paint: (text: string) => string]> = [
        [passed.length, `${passed.length} passed`, pc.green],
        [critical, `${critical} critical`, pc.red],
        [notes, countOf(notes, 'note'), pc.yellow],
        [questions.length, countOf(questions.length, 'question'), pc.cyan],
        [unreadable.length, countOf(unreadable.length, 'syntax error'), pc.red],
        [unsupported.length, `${unsupported.length} not supported`, pc.red],
    ];
    return counts
        .filter(([count]) => count > 0)
        .map(([, text, paint]) => paint(text))
        .join(', ');
}

function summarize({ issues, questions, unsupported, unreadable }: ScanResult): string {
    const critical = issues.filter(isCritical).length;
    if (unreadable.length > 0) return pc.red('Fix the syntax errors first.');
    if (unsupported.length > 0) return pc.red('FlareNet cannot host this project yet.');
    if (critical > 0) return pc.red(`Fix ${countOf(critical, 'critical issue')}.`);
    if (questions.length > 0) return pc.yellow('Answer the questions to continue.');
    return pc.green('Ready to host.');
}
