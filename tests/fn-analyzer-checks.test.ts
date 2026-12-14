import { describe, expect, test } from 'vitest';
import { runAnalyzers } from '../src/analyzers/index.js';
import { createProject } from './fn-util-project.js';

const READY_PROJECT = {
    'package.json': JSON.stringify({
        name: 'api',
        main: 'index.js',
        scripts: { start: 'node index.js' },
        engines: { node: '>=20' },
        dependencies: { express: '^5.0.0' },
    }),
    'package-lock.json': '{}',
    'index.js': [
        "app.get('/health', (req, res) => res.json({ status: 'ok' }));",
        'app.listen(process.env.PORT || 3000);',
    ].join('\n'),
};

async function findIssues(changes: Record<string, string>) {
    const projectPath = await createProject({ ...READY_PROJECT, ...changes });
    const { issues } = await runAnalyzers(projectPath);
    return issues.map(({ title, line }) => (line ? `${title}:${line}` : title));
}

describe('runAnalyzers', () => {
    test('finds no issues in a ready project', async () => {
        const result = await runAnalyzers(await createProject(READY_PROJECT));

        expect(result.issues).toEqual([]);
        expect(result.passed).toHaveLength(12);
        expect(result.framework).toBe('Express');
    });

    test('rejects a folder without package.json', async () => {
        await expect(runAnalyzers(await createProject())).rejects.toThrow('No package.json found');
    });

    test('reports every missing package.json setting', async () => {
        const projectPath = await createProject({ 'package.json': '{}' });
        const { issues } = await runAnalyzers(projectPath);

        expect(issues.map(({ id }) => id)).toEqual([
            'missing-package-name',
            'missing-entry-point',
            'missing-start-script',
            'missing-lockfile',
            'missing-health-endpoint',
            'missing-node-version',
        ]);
    });

    test.each([
        ['a hardcoded port', { 'a.js': 'x();\napp.listen(4000);' }, 'Hardcoded port number:2'],
        [
            'a secret in code',
            { 'a.js': 'const password = "hunter2-hunter2";' },
            'Hardcoded secret: Hardcoded secret value:1',
        ],
        [
            'an AWS key',
            { 'a.js': 'const id = "AKIAABCDEFGHIJKLMNOP";' },
            'Hardcoded secret: AWS access key:1',
        ],
        [
            'a .env file with values',
            { '.env': 'API_KEY=abcdef' },
            'Committed .env file with real values: .env',
        ],
        [
            'a malware signature',
            { 'a.js': 'eval(atob("eA=="));' },
            'Malware signature detected: Obfuscated eval bomb',
        ],
        [
            'a zero-delay interval',
            { 'a.js': 'setInterval(tick, 0);' },
            'Dangerous pattern: setInterval with 0ms delay:1',
        ],
        ['another language', { 'tool.py': '' }, 'Non-Node.js source files found'],
    ])('reports %s', async (_name, changes, issue) => {
        expect(await findIssues(changes)).toEqual([issue]);
    });

    test.each([
        ['a database port', { 'a.js': 'const db = { port: 5432 };' }],
        ['a commented port', { 'a.js': '// app.listen(4000);' }],
        ['a port in a test file', { 'a.test.js': 'app.listen(4000);' }],
        ['a placeholder secret', { 'a.js': 'const password = "your-password";' }],
        ['a template .env file', { '.env.example': 'API_KEY=abcdef' }],
        ['code in node_modules', { 'node_modules/a/a.js': 'app.listen(4000);' }],
    ])('ignores %s', async (_name, changes) => {
        expect(await findIssues(changes)).toEqual([]);
    });
});
