import { GoogleGenAI } from '@google/genai';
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

export class GeminiProvider implements AIProvider {
  name = 'Gemini';
  private client: GoogleGenAI;
  private model: string;

  constructor(apiKey: string, model = 'gemini-2.0-flash') {
    this.client = new GoogleGenAI({ apiKey });
    this.model = model;
  }

  async runLoop(
    systemPrompt: string,
    tools: readonly ToolDefinition[],
    onStep: (step: AgentStep) => void,
    execTool: (call: ToolCall) => Promise<ToolResult>
  ): Promise<boolean> {
    const geminiTools = [{
      functionDeclarations: tools.map(t => ({
        name: t.name,
        description: t.description,
        parameters: {
          type: 'OBJECT' as const,
          properties: Object.fromEntries(
            Object.entries(t.input_schema.properties).map(([k, v]) => [
              k,
              { type: 'STRING', description: (v as { description: string }).description },
            ])
          ),
          required: [...(t.input_schema.required as readonly string[])],
        },
      })),
    }];

    const chat = this.client.chats.create({
      model: this.model,
      config: {
        systemInstruction: systemPrompt,
        tools: geminiTools,
      },
    });

    let userMessage = 'Begin normalization. Fix all issues in order.';

    for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
      const response = await withTimeout(chat.sendMessage({ message: userMessage }), AI_TIMEOUT_MS);
      const candidate = response.candidates?.[0];
      if (!candidate) break;

      const functionCalls: Array<{ name: string; args: Record<string, string> }> = [];

      for (const part of candidate.content?.parts ?? []) {
        if (part.text) {
          if (part.text.trim()) onStep({ type: 'message', content: part.text });
          if (isCompletionSignal(part.text)) return true;
        }
        if (part.functionCall) {
          functionCalls.push({
            name: part.functionCall.name!,
            args: part.functionCall.args as Record<string, string>,
          });
        }
      }

      if (functionCalls.length === 0) return true;

      const resultParts: string[] = [];

      for (const fc of functionCalls) {
        onStep({ type: 'tool_call', content: JSON.stringify(fc.args), toolName: fc.name });
        const result = await execTool({ name: fc.name, input: fc.args });
        onStep({ type: 'tool_result', content: result.output.slice(0, 600), toolName: fc.name, success: result.success });
        resultParts.push(`${fc.name} returned: ${result.output.slice(0, 400)}`);
      }

      userMessage = resultParts.join('\n\n');
    }
    return false;
  }
}
