import type { AnalyzerResult } from '../types.js';
import { buildSystemPrompt } from './system-prompt.js';
import { TOOL_DEFINITIONS, executeTool } from './tools.js';
import { createProvider, type ProviderName } from './providers/index.js';
import { displayStep, displayAgentHeader, displayAgentDone } from '../ui/agent-display.js';

export async function runAgent(
  projectPath: string,
  result: AnalyzerResult,
  providerName: ProviderName
): Promise<boolean> {
  const provider = await createProvider(providerName);
  const systemPrompt = buildSystemPrompt(result);

  displayAgentHeader(provider.name, result.issues.length);

  const completed = await provider.runLoop(
    systemPrompt,
    TOOL_DEFINITIONS,
    (step) => displayStep(step),
    (call) => executeTool(call, projectPath)
  );

  if (completed) {
    displayAgentDone();
  } else {
    console.log('');
    console.log('  ⚠  Agent hit iteration limit — some issues may remain.');
    console.log('     Re-run to continue: flarenet normalize --model ' + providerName);
    console.log('');
  }

  return completed;
}

export { type ProviderName };
