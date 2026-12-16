import { expect, test } from 'vitest';
import { buildSystemPrompt } from '../src/agent/fn-agent-system-prompt.js';

test('lists the issues and uses the health route of the framework', () => {
    const prompt = buildSystemPrompt({
        projectName: 'api',
        framework: 'Koa',
        config: {
            version: 1,
            runtime: { node: '20', packageManager: 'npm' },
            commands: { start: 'node index.js' },
            health: '/health',
            needs: {},
            env: {},
        },
        questions: [],
        unsupported: [],
        passed: ['Lockfile found (npm)'],
        issues: [
            {
                id: 'port',
                rule: 3,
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
    expect(prompt).toContain('No scaling issues.');
    expect(prompt).toContain('- Lockfile found (npm)');
    expect(prompt).toContain("ctx.path !== '/health'");
});
