import type { TOOL_DEFINITIONS, ToolCall, ToolResult } from '../tools.js';

export type ToolDefinition = typeof TOOL_DEFINITIONS[number];

export interface AgentStep {
  type: 'tool_call' | 'tool_result' | 'message';
  content: string;
  toolName?: string;
  success?: boolean;
}

export interface AIProvider {
  name: string;
  runLoop(
    systemPrompt: string,
    tools: readonly ToolDefinition[],
    onStep: (step: AgentStep) => void,
    execTool: (call: ToolCall) => Promise<ToolResult>
  ): Promise<boolean>; // true = completed, false = hit iteration limit
}
