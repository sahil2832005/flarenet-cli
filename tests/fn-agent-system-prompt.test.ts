import { expect, test } from 'vitest';
import { buildSystemPrompt } from '../src/agent/fn-agent-system-prompt.js';

test('lists the issues and uses the health route of the framework', () => {
    const prompt = buildSystemPrompt({
        projectName: 'api',
        framework: 'Koa',
        entryPoint: 'index.js',
        passed: ['Lockfile found (npm)'],
        issues: [
            {
                id: 'port',
                severity: 'critical',
                title: 'Hardcoded port number',
                file: 'index.js',
                line: 3,
                current: 'app.listen(4000)',
                required: 'app.listen(process.env.PORT || 4000)',
                fix: 'Use PORT',
            },
        ],
    });

    expect(prompt).toContain('### critical 1: Hardcoded port number\nFile: index.js (line 3)');
    expect(prompt).toContain('No warning issues.');
    expect(prompt).toContain('- Lockfile found (npm)');
    expect(prompt).toContain("ctx.path !== '/health'");
});
