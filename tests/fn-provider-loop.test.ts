import { beforeEach, describe, expect, test, vi } from 'vitest';
import { TOOL_DEFINITIONS } from '../src/agent/fn-agent-tools.js';
import { ClaudeProvider } from '../src/agent/providers/fn-provider-claude.js';
import { GeminiProvider } from '../src/agent/providers/fn-provider-gemini.js';
import { OpenAIProvider } from '../src/agent/providers/fn-provider-openai.js';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock('@anthropic-ai/sdk', () => ({
    default: class {
        messages = { create: send };
    },
}));
vi.mock('openai', () => ({
    default: class {
        chat = { completions: { create: send } };
    },
}));
vi.mock('@google/genai', () => ({
    Type: { OBJECT: 'OBJECT', STRING: 'STRING' },
    GoogleGenAI: class {
        chats = { create: () => ({ sendMessage: send }) };
    },
}));

const INPUT = { path: 'a.js' };
const DONE = 'NORMALIZATION_COMPLETE';

const providers = [
    {
        provider: new ClaudeProvider('key'),
        toolCall: {
            content: [{ type: 'tool_use', id: '1', name: 'read_file', input: INPUT }],
        },
        done: { content: [{ type: 'text', text: DONE }] },
    },
    {
        provider: new OpenAIProvider('key'),
        toolCall: {
            choices: [
                {
                    message: {
                        content: null,
                        tool_calls: [
                            {
                                id: '1',
                                function: { name: 'read_file', arguments: JSON.stringify(INPUT) },
                            },
                        ],
                    },
                },
            ],
        },
        done: { choices: [{ message: { content: DONE } }] },
    },
    {
        provider: new GeminiProvider('key'),
        toolCall: {
            candidates: [
                { content: { parts: [{ functionCall: { name: 'read_file', args: INPUT } }] } },
            ],
        },
        done: { candidates: [{ content: { parts: [{ text: DONE }] } }] },
    },
];

describe.each(providers)('$provider.name provider', ({ provider, toolCall, done }) => {
    const execTool = vi.fn();
    const onStep = vi.fn();
    const run = () => provider.runLoop('system', TOOL_DEFINITIONS, onStep, execTool);

    beforeEach(() => {
        vi.resetAllMocks();
        execTool.mockResolvedValue({ success: true, output: 'file content' });
    });

    test('runs the requested tool, then finishes', async () => {
        send.mockResolvedValueOnce(toolCall).mockResolvedValueOnce(done);

        expect(await run()).toBe(true);
        expect(execTool).toHaveBeenCalledExactlyOnceWith({ name: 'read_file', input: INPUT });
        expect(onStep.mock.calls.map(([step]) => step.type)).toEqual([
            'tool_call',
            'tool_result',
            'message',
        ]);
    });

    test('sends the tool result back to the model', async () => {
        send.mockResolvedValueOnce(toolCall).mockResolvedValueOnce(done);
        await run();

        expect(JSON.stringify(send.mock.calls[1])).toContain('file content');
    });

    test('stops at the iteration limit', async () => {
        send.mockResolvedValue(toolCall);

        expect(await run()).toBe(false);
        expect(send).toHaveBeenCalledTimes(40);
    });
});
