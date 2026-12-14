import OpenAI from 'openai';
import type {
    AIProvider,
    StepHandler,
    ToolDefinition,
    ToolExecutor,
} from '../../types/fn-type-provider.js';
import { isCompletionSignal } from '../fn-agent-completion.js';
import { MAX_ITERATIONS, runTool, START_MESSAGE, withTimeout } from './fn-provider-shared.js';

export class OpenAIProvider implements AIProvider {
    readonly name = 'OpenAI';
    private readonly client: OpenAI;

    constructor(
        apiKey: string,
        private readonly model = 'gpt-4o',
    ) {
        this.client = new OpenAI({ apiKey });
    }

    async runLoop(
        systemPrompt: string,
        tools: readonly ToolDefinition[],
        onStep: StepHandler,
        execTool: ToolExecutor,
    ): Promise<boolean> {
        const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: START_MESSAGE },
        ];

        for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
            const response = await withTimeout(
                this.client.chat.completions.create({
                    model: this.model,
                    tools: tools.map(toOpenAITool),
                    messages,
                }),
            );

            const message = response.choices[0]?.message;
            if (!message) return false;

            const { content, tool_calls: toolCalls = [] } = message;
            messages.push({ role: 'assistant', content, tool_calls: message.tool_calls });

            if (content) {
                onStep({ type: 'message', content });
                if (isCompletionSignal(content)) return true;
            }
            if (toolCalls.length === 0) return true;

            for (const { id, function: fn } of toolCalls) {
                const call = { name: fn.name, input: parseArguments(fn.arguments) };
                const { output } = await runTool(call, onStep, execTool);
                messages.push({ role: 'tool', content: output, tool_call_id: id });
            }
        }

        return false;
    }
}

function toOpenAITool(tool: ToolDefinition): OpenAI.Chat.ChatCompletionTool {
    return {
        type: 'function',
        function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.input_schema,
        },
    };
}

// The model can send invalid JSON. The tool then reports the missing input.
function parseArguments(json: string): Record<string, string> {
    try {
        return JSON.parse(json) as Record<string, string>;
    } catch {
        return {};
    }
}
