import { expect, test } from 'vitest';
import { buildSystemPrompt } from '../src/agent/fn-agent-system-prompt.js';
import type { Issue } from '../src/types/fn-type-scan.js';

const PORT_ISSUE: Issue = {
    id: 'port',
    rule: 3,
    severity: 'critical',
    title: 'Hardcoded port number',
    file: 'index.js',
    line: 3,
    current: 'app.listen(4000)',
    required: 'app.listen(process.env.PORT || 4000)',
    fix: 'Use PORT',
};

function promptWith(issue: Issue): string {
    return buildSystemPrompt({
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
        unreadable: [],
        variables: [],
        passed: ['Lockfile found (npm)'],
        issues: [issue],
    });
}

test('lists the issues and uses the health route of the framework', () => {
    const prompt = promptWith(PORT_ISSUE);

    expect(prompt).toContain('### critical 1: Hardcoded port number\nFile: index.js (line 3)');
    expect(prompt).toContain('No scaling issues.');
    expect(prompt).toContain('- Lockfile found (npm)');
    expect(prompt).toContain("ctx.path !== '/health'");
    expect(prompt).toContain('### TypeScript output');
    expect(prompt).toContain('right after the app is created');
    expect(prompt).toContain('lockfiles, .github/, or .env files other than');
    expect(prompt).toContain('region: process.env.AWS_REGION');
    expect(prompt).not.toContain('Also in:');
});

test('names the other files that the fix changes', () => {
    const prompt = promptWith({ ...PORT_ISSUE, files: ['index.js', 'src/app.js', 'src/db.js'] });

    expect(prompt).toContain('File: index.js (line 3)\nAlso in: src/app.js, src/db.js\n');
});
