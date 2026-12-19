import pc from 'picocolors';
import type { FlarenetConfig, Issue, ScanResult } from '../types/fn-type-scan.js';

const LABEL_WIDTH = 10;

/** Prints what the project needs, the state of each rule and the open questions. */
export function showResults(result: ScanResult): void {
    const { projectName, framework, passed, issues, questions, unsupported, unreadable } = result;

    console.log(`\nProject: ${pc.bold(projectName)} (${framework})`);
    showNeeds(result);

    console.log(pc.bold('\nRules'));
    for (const message of passed) showLine(pc.green, 'pass', message);
    for (const issue of issues) {
        const color = issue.severity === 'critical' ? pc.red : pc.yellow;
        showLine(color, issue.severity, describeIssue(issue));
    }

    if (questions.length > 0) console.log(pc.bold('\nQuestions'));
    for (const { message, options } of questions) {
        showLine(pc.cyan, 'question', `${message} ${pc.dim(`(${options.join(', ')})`)}`);
    }

    if (unreadable.length > 0) console.log(pc.bold('\nCould not read'));
    for (const { file, line, reason } of unreadable) {
        showLine(pc.red, 'syntax', `${line ? `${file}:${line}` : file} ${pc.dim(reason)}`);
    }

    if (unsupported.length > 0) console.log(pc.bold('\nNot supported yet'));
    for (const name of unsupported) showLine(pc.red, 'blocked', name);

    console.log(`\n${summarize(result)}\n`);
}

/** Prints what flarenet.json tells FlareNet to create and run. */
export function showConfig(config: FlarenetConfig): void {
    const { runtime, commands, health } = config;
    console.log(pc.bold('\nflarenet.json'));
    showLine(pc.cyan, 'node', `${runtime.node} (${runtime.packageManager})`);
    for (const [name, command] of Object.entries(commands)) showLine(pc.cyan, name, command);
    showLine(pc.cyan, 'health', health);
    showNeeds({ config });
    console.log();
}

function showNeeds({ config }: Pick<ScanResult, 'config'>): void {
    const services = Object.entries(config.needs).map(([type, need]) => `${type} (${need.env})`);
    const variables = Object.entries(config.env);
    const namesFrom = (source: 'generated' | 'user') =>
        variables
            .filter(([, { from }]) => from === source)
            .map(([name, { optional }]) => (optional ? pc.dim(`${name} (optional)`) : name))
            .join(', ');

    console.log(pc.bold('\nNeeds'));
    showLine(pc.cyan, 'services', services.join(', ') || 'none');
    showLine(pc.cyan, 'generated', namesFrom('generated') || 'none');
    showLine(pc.cyan, 'from you', namesFrom('user') || 'none');
}

function describeIssue(issue: Issue): string {
    const location = issue.line ? `${issue.file}:${issue.line}` : issue.file;
    return `Rule ${issue.rule}: ${issue.title} ${pc.dim(`(${location})`)}`;
}

function showLine(color: (text: string) => string, label: string, text: string): void {
    console.log(`  ${color(label.padEnd(LABEL_WIDTH))}${text}`);
}

function summarize({ issues, questions, unsupported, unreadable }: ScanResult): string {
    const critical = issues.filter((issue) => issue.severity === 'critical').length;
    if (unreadable.length > 0) return pc.red('Fix the syntax errors first.');
    if (unsupported.length > 0) return pc.red('FlareNet cannot host this project yet.');
    if (critical > 0) return pc.red(`Fix ${critical} critical issue${critical === 1 ? '' : 's'}.`);
    if (questions.length > 0) return pc.yellow('Answer the questions to continue.');
    if (issues.length > 0) return pc.yellow('Ready to host as a single copy.');
    return pc.green('Ready to host and scale.');
}
