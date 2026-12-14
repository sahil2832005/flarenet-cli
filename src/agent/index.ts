import type { AnalyzerResult } from '../types/fn-type-analyzer.js';
import type { ProviderName } from '../types/fn-type-provider.js';
import { displayAgentHeader, displayStep } from '../ui/fn-ui-agent-display.js';
import { buildSystemPrompt } from './fn-agent-system-prompt.js';
import { executeTool, TOOL_DEFINITIONS } from './fn-agent-tools.js';
import { createProvider } from './providers/index.js';

/** Runs the AI agent on the issues of a project. Returns false if it did not finish. */
export async function runAgent(
    projectPath: string,
    result: AnalyzerResult,
    providerName: ProviderName,
): Promise<boolean> {
    const provider = await createProvider(providerName);
    displayAgentHeader(provider.name, result.issues.length);

    return provider.runLoop(buildSystemPrompt(result), TOOL_DEFINITIONS, displayStep, (call) =>
        executeTool(call, projectPath),
    );
}
