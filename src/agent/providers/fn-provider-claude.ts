import Anthropic from '@anthropic-ai/sdk';
import type {
    AIProvider,
    StepHandler,
    ToolDefinition,
    ToolExecutor,
} from '../../types/fn-type-provider.js';
import { isCompletionSignal } from '../fn-agent-completion.js';
import { MAX_ITERATIONS, runTool, START_MESSAGE, withTimeout } from './fn-provider-shared.js';

const MAX_TOKENS = 4096;

export class ClaudeProvider implements AIProvider {
    readonly name = 'Claude';
    private readonly client: Anthropic;

    constructor(
        apiKey: string,
        private readonly model = 'claude-sonnet-5-5',
    ) {
        this.client = new Anthropic({ apiKey });
    }

    async runLoop(
        systemPrompt: string,
        tools: readonly ToolDefinition[],
        onStep: StepHandler,
        execTool: ToolExecutor,
    ): Promise<boolean> {
        const messages: Anthropic.MessageParam[] = [{ role: 'user', content: START_MESSAGE }];

        for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
            const response = await withTimeout(
                this.client.messages.create({
                    model: this.model,
                    max_tokens: MAX_TOKENS,
                    system: systemPrompt,
                    tools: [...tools],
                    messages,
                }),
            );
            messages.push({ role: 'assistant', content: response.content });

            for (const block of response.content) {
                if (block.type !== 'text') continue;
                if (block.text.trim()) onStep({ type: 'message', content: block.text });
                if (isCompletionSignal(block.text)) return true;
            }

            const toolUses = response.content.filter((block) => block.type === 'tool_use');
            if (toolUses.length === 0) return true;

            const results: Anthropic.ToolResultBlockParam[] = [];
            for (const { id, name, input } of toolUses) {
                const call = { name, input: input as Record<string, string> };
                const { output } = await runTool(call, onStep, execTool);
                results.push({ type: 'tool_result', tool_use_id: id, content: output });
            }
            messages.push({ role: 'user', content: results });
        }

        return false;
    }
}
