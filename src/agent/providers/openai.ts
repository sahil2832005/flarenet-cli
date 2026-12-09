import OpenAI from 'openai';
import type { AIProvider, AgentStep, ToolDefinition } from './types.js';
import type { ToolCall, ToolResult } from '../tools.js';
import { isCompletionSignal } from '../completion.js';

const MAX_ITERATIONS = 40;
const AI_TIMEOUT_MS = 120_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`AI request timed out after ${ms / 1000}s`)), ms)
    ),
  ]);
}

export class OpenAIProvider implements AIProvider {
  name = 'OpenAI';
  private client: OpenAI;
  private model: string;

  constructor(apiKey: string, model = 'gpt-4o') {
    this.client = new OpenAI({ apiKey });
    this.model = model;
  }

  async runLoop(
    systemPrompt: string,
    tools: readonly ToolDefinition[],
    onStep: (step: AgentStep) => void,
    execTool: (call: ToolCall) => Promise<ToolResult>
  ): Promise<boolean> {
    const oaiTools: OpenAI.Chat.ChatCompletionTool[] = tools.map(t => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.input_schema,
      },
    }));

    const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: 'Begin normalization. Fix all issues in order.' },
    ];

    for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
      const response = await withTimeout(this.client.chat.completions.create({
        model: this.model,
        tools: oaiTools,
        messages,
      }), AI_TIMEOUT_MS);

      const choice = response.choices[0];
      if (!choice) break;

      messages.push({
        role: 'assistant',
        content: choice.message.content,
        tool_calls: choice.message.tool_calls,
      });

      if (choice.message.content) {
        onStep({ type: 'message', content: choice.message.content });
        if (isCompletionSignal(choice.message.content)) return true;
      }

      const toolCalls = choice.message.tool_calls ?? [];
      if (toolCalls.length === 0) return true;

      for (const tc of toolCalls) {
        let args: Record<string, string> = {};
        try { args = JSON.parse(tc.function.arguments) as Record<string, string>; } catch { /* noop */ }

        onStep({ type: 'tool_call', content: tc.function.arguments, toolName: tc.function.name });
        const result = await execTool({ name: tc.function.name, input: args });
        onStep({ type: 'tool_result', content: result.output.slice(0, 600), toolName: tc.function.name, success: result.success });

        messages.push({ role: 'tool', content: result.output, tool_call_id: tc.id });
      }
    }
    return false;
  }
}
