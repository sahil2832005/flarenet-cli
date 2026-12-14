import { type FunctionDeclaration, GoogleGenAI, Type } from '@google/genai';
import type {
    AIProvider,
    StepHandler,
    ToolCall,
    ToolDefinition,
    ToolExecutor,
} from '../../types/fn-type-provider.js';
import { isCompletionSignal } from '../fn-agent-completion.js';
import { MAX_ITERATIONS, runTool, START_MESSAGE, withTimeout } from './fn-provider-shared.js';

const MAX_RESULT_CHARS = 400;

export class GeminiProvider implements AIProvider {
    readonly name = 'Gemini';
    private readonly client: GoogleGenAI;

    constructor(
        apiKey: string,
        private readonly model = 'gemini-2.0-flash',
    ) {
        this.client = new GoogleGenAI({ apiKey });
    }

    async runLoop(
        systemPrompt: string,
        tools: readonly ToolDefinition[],
        onStep: StepHandler,
        execTool: ToolExecutor,
    ): Promise<boolean> {
        const chat = this.client.chats.create({
            model: this.model,
            config: {
                systemInstruction: systemPrompt,
                tools: [{ functionDeclarations: tools.map(toGeminiTool) }],
            },
        });
        let message = START_MESSAGE;

        for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
            const response = await withTimeout(chat.sendMessage({ message }));
            const candidate = response.candidates?.[0];
            if (!candidate) return false;

            const calls: ToolCall[] = [];
            for (const { text, functionCall } of candidate.content?.parts ?? []) {
                if (text) {
                    if (text.trim()) onStep({ type: 'message', content: text });
                    if (isCompletionSignal(text)) return true;
                }
                if (functionCall?.name) {
                    const input = (functionCall.args ?? {}) as Record<string, string>;
                    calls.push({ name: functionCall.name, input });
                }
            }
            if (calls.length === 0) return true;

            const results: string[] = [];
            for (const call of calls) {
                const { output } = await runTool(call, onStep, execTool);
                results.push(`${call.name} returned: ${output.slice(0, MAX_RESULT_CHARS)}`);
            }
            message = results.join('\n\n');
        }

        return false;
    }
}

function toGeminiTool(tool: ToolDefinition): FunctionDeclaration {
    const properties = Object.entries(tool.input_schema.properties).map(
        ([name, { description }]) => [name, { type: Type.STRING, description }] as const,
    );

    return {
        name: tool.name,
        description: tool.description,
        parameters: {
            type: Type.OBJECT,
            properties: Object.fromEntries(properties),
            required: tool.input_schema.required,
        },
    };
}
