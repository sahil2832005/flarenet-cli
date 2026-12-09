import type { AnalyzerResult, Issue } from '../types.js';

export function buildSystemPrompt(result: AnalyzerResult): string {
  const critical = result.issues.filter(i => i.severity === 'critical');
  const warnings = result.issues.filter(i => i.severity === 'warning');
  const totalIssues = result.issues.length;

  return `You are the FlarNet normalization agent. Your job is to fix a Node.js codebase so it meets FlarNet's deployment requirements.

## Project
Name: ${result.projectName}
Framework: ${result.framework}
Entry point: ${result.entryPoint}
Issues to fix: ${totalIssues}

## Your Rules
1. Fix ONLY the issues listed below — no refactoring, no renaming, no extra changes.
2. Make the smallest possible change that fixes each issue.
3. After writing any file, verify with read_file that the change is correct.
4. Work through issues one at a time, in order.
5. After all fixes, run: npm install to confirm dependencies are clean.
6. When every issue is fixed, output exactly: NORMALIZATION_COMPLETE

## Issues to Fix
${formatIssues(critical, 'CRITICAL')}
${formatIssues(warnings, 'WARNING')}

## Already Passing (do not touch)
${result.passed.length > 0 ? result.passed.map(p => `- ${p}`).join('\n') : '- (none)'}

## Tools Available
- read_file(path) — read a file in the project
- write_file(path, content) — write a file (creates or overwrites)
- list_files(directory?) — list files in a directory
- run_command(command) — run npm/node/npx commands

Start with the first critical issue now.`;
}

function formatIssues(issues: Issue[], label: string): string {
  if (issues.length === 0) return `No ${label} issues.\n`;

  return issues.map((issue, i) => {
    const lines = [
      `### ${label} ${i + 1}: ${issue.title}`,
      `File: ${issue.file}${issue.line ? ` (line ${issue.line})` : ''}`,
    ];
    if (issue.current) lines.push(`Current: \`${issue.current}\``);
    if (issue.required) lines.push(`Required: \`${issue.required}\``);
    lines.push(`Fix: ${issue.fix}`);
    return lines.join('\n');
  }).join('\n\n') + '\n';
}
