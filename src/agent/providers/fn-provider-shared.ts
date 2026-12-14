import type {
    StepHandler,
    ToolCall,
    ToolExecutor,
    ToolResult,
} from '../../types/fn-type-provider.js';

export const MAX_ITERATIONS = 40;
export const START_MESSAGE = 'Begin normalization. Fix all issues in order.';

const AI_TIMEOUT_MS = 120_000;
const MAX_STEP_CHARS = 600;

/** Rejects when an AI request takes longer than the time limit. */
export async function withTimeout<T>(request: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
        const error = new Error(`AI request timed out after ${AI_TIMEOUT_MS / 1000}s`);
        timer = setTimeout(() => reject(error), AI_TIMEOUT_MS);
    });

    try {
        return await Promise.race([request, timeout]);
    } finally {
        clearTimeout(timer);
    }
}

/** Runs a tool and reports the call and its result. */
export async function runTool(
    call: ToolCall,
    onStep: StepHandler,
    execTool: ToolExecutor,
): Promise<ToolResult> {
    onStep({ type: 'tool_call', content: JSON.stringify(call.input), toolName: call.name });

    const result = await execTool(call);
    onStep({
        type: 'tool_result',
        content: result.output.slice(0, MAX_STEP_CHARS),
        toolName: call.name,
        success: result.success,
    });

    return result;
}
