import pc from 'picocolors';
import type { AnalyzerResult, Issue, IssueSeverity } from '../types/fn-type-analyzer.js';

const LABEL_WIDTH = 10;

/** Prints the passed checks, the issues and a summary. */
export function showResults(result: AnalyzerResult): void {
    const { issues, passed, projectName, framework } = result;

    console.log(`\nProject: ${pc.bold(projectName)} (${framework})\n`);
    for (const message of passed) {
        console.log(`  ${pc.green('pass'.padEnd(LABEL_WIDTH))}${pc.dim(message)}`);
    }
    for (const issue of issues) {
        const location = issue.line ? `${issue.file}:${issue.line}` : issue.file;
        console.log(`  ${severityLabel(issue.severity)}${issue.title} ${pc.dim(`(${location})`)}`);
    }
    console.log(`\n${summarize(issues)}\n`);
}

function severityLabel(severity: IssueSeverity): string {
    const color = severity === 'critical' ? pc.red : pc.yellow;
    return color(severity.padEnd(LABEL_WIDTH));
}

function summarize(issues: Issue[]): string {
    if (issues.length === 0) return pc.green('All checks passed');

    const critical = issues.filter((issue) => issue.severity === 'critical').length;
    return `${critical} critical, ${issues.length - critical} warning`;
}
