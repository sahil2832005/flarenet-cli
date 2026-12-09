import Anthropic from '@anthropic-ai/sdk';
import type { AIProvider, AgentStep, ToolDefinition } from './types.js';
import type { ToolCall, ToolResult } from '../tools.js';
import { isCompletionSignal } from '../completion.js';

const MAX_ITERATIONS = 40;
const AI_TIMEOUT_MS = 120_000;

export class ClaudeProvider implements AIProvider {
  name = 'Claude';
  private client: Anthropic;
  private model: string;

  constructor(apiKey: string, model = 'claude-sonnet-5-5') {
    this.client = new Anthropic({ apiKey });
    this.model = model;
  }

  async runLoop(
    systemPrompt: string,
    tools: readonly ToolDefinition[],
    onStep: (step: AgentStep) => void,
    execTool: (call: ToolCall) => Promise<ToolResult>
  ): Promise<boolean> {
    const messages: Anthropic.MessageParam[] = [
      { role: 'user', content: 'Begin normalization. Fix all issues in order.' },
    ];

    for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
      let response: Anthropic.Message;
      try {
        response = await this.client.messages.create({
          model: this.model,
          max_tokens: 4096,
          system: systemPrompt,
          tools: tools.map(t => ({
            name: t.name,
            description: t.description,
            input_schema: t.input_schema,
          })),
          messages,
        }, { signal: controller.signal });
      } catch (err) {
        if ((err as Error).name === 'AbortError' || String((err as Error).message).includes('abort')) {
          throw new Error(`AI request timed out after ${AI_TIMEOUT_MS / 1000}s`);
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }

      messages.push({ role: 'assistant', content: response.content });

      const toolUseBlocks: Anthropic.ToolUseBlock[] = [];

      for (const block of response.content) {
        if (block.type === 'text') {
          if (block.text.trim()) {
            onStep({ type: 'message', content: block.text });
          }
          if (isCompletionSignal(block.text)) return true;
        }
        if (block.type === 'tool_use') {
          toolUseBlocks.push(block);
        }
      }

      if (toolUseBlocks.length === 0) return true;

      const toolResults: Anthropic.ToolResultBlockParam[] = [];

      for (const toolUse of toolUseBlocks) {
        onStep({
          type: 'tool_call',
          content: JSON.stringify(toolUse.input),
          toolName: toolUse.name,
        });

        const result = await execTool({
          name: toolUse.name,
          input: toolUse.input as Record<string, string>,
        });

        onStep({
          type: 'tool_result',
          content: result.output.slice(0, 600),
          toolName: toolUse.name,
          success: result.success,
        });

        toolResults.push({
          type: 'tool_result',
          tool_use_id: toolUse.id,
          content: result.output,
        });
      }

      messages.push({ role: 'user', content: toolResults });
    }
    return false;
  }
}
