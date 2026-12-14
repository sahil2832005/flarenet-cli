import pc from 'picocolors';
import type { AgentStep } from '../types/fn-type-provider.js';

const MAX_MESSAGE_LINES = 2;
const MAX_MESSAGE_WIDTH = 100;
const MAX_RESULT_WIDTH = 80;
const MAX_INPUT_WIDTH = 60;

/** Prints the provider name and the number of issues to fix. */
export function displayAgentHeader(providerName: string, issueCount: number): void {
    const issues = `${issueCount} issue${issueCount === 1 ? '' : 's'}`;
    console.log(`\n${pc.bold('FlareNet agent')} (${providerName}): fixing ${issues}\n`);
}

/** Prints one step of the agent. */
export function displayStep(step: AgentStep): void {
    switch (step.type) {
        case 'tool_call':
            console.log(`  ${pc.cyan(step.toolName ?? 'tool')} ${previewInput(step.content)}`);
            return;
        case 'tool_result':
            displayToolResult(step);
            return;
        case 'message':
            displayMessage(step.content);
    }
}

function displayToolResult(step: AgentStep): void {
    const status = step.success ? pc.green('ok') : pc.red('failed');
    const [firstLine] = step.content.split('\n');
    console.log(`    ${status} ${pc.dim(firstLine.slice(0, MAX_RESULT_WIDTH))}`);
}

function displayMessage(message: string): void {
    const lines = message.split('\n').filter((line) => line.trim());
    for (const line of lines.slice(0, MAX_MESSAGE_LINES)) {
        if (line.length < MAX_MESSAGE_WIDTH) console.log(`  ${pc.dim(line)}`);
    }
}

function previewInput(json: string): string {
    const [first] = Object.values(JSON.parse(json) as Record<string, unknown>);
    return (typeof first === 'string' ? first : json).slice(0, MAX_INPUT_WIDTH);
}
