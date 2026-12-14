export type ProviderName = 'claude' | 'gemini' | 'openai';

export interface ToolCall {
    name: string;
    input: Record<string, string>;
}

export interface ToolResult {
    success: boolean;
    output: string;
}

export interface ToolDefinition {
    name: string;
    description: string;
    input_schema: {
        type: 'object';
        properties: Record<string, { type: 'string'; description: string }>;
        required: string[];
    };
}

export interface AgentStep {
    type: 'tool_call' | 'tool_result' | 'message';
    content: string;
    toolName?: string;
    success?: boolean;
}

export type StepHandler = (step: AgentStep) => void;
export type ToolExecutor = (call: ToolCall) => Promise<ToolResult>;

export interface AIProvider {
    name: string;

    /** Resolves to true when the agent finishes, or false when it hits the iteration limit. */
    runLoop(
        systemPrompt: string,
        tools: readonly ToolDefinition[],
        onStep: StepHandler,
        execTool: ToolExecutor,
    ): Promise<boolean>;
}
