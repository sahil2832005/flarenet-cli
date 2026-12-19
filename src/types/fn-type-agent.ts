/** One step that Claude Code reports while it works. */
export interface AgentStep {
    type: 'tool_call' | 'tool_result' | 'message';
    content: string;
    toolName?: string;
    success?: boolean;
}

export type StepHandler = (step: AgentStep) => void;
