import { describe, expect, test } from 'vitest';
import { packageWith, scanWith } from './fn-util-project.js';

const ESCAPE = '\u001b]0;title\u0007';
const LARGE = 200_000;
const CALLS = Array(200).fill('npm run a && npm run b').join(' && ');
const MAX_SCAN_MS = 8_000;

describe('projects made to harm the CLI', () => {
    test('control characters do not reach the terminal', async () => {
        const scripts = { start: 'node index.js', worker: `node ${ESCAPE}worker.js` };
        const result = await scanWith({
            'package.json': packageWith({ name: `api${ESCAPE}`, scripts }),
            'env.js': `process.env['A${ESCAPE}'];`,
        });

        expect(result.projectName).toBe('api ]0;title ');
        // eslint-disable-next-line no-control-regex
        expect(JSON.stringify(result)).not.toMatch(/\\u00[01]|[\u0000-\u001f]/);
    });

    test.each([
        ['a number as a script', { scripts: { start: 7 } }],
        ['a list of dependencies', { dependencies: ['express'] }],
        ['a number as the name', { name: 5, main: 5, type: 5 }],
        ['a text as the scripts', { scripts: 'node index.js', engines: 'node 22' }],
        ['null', { scripts: null, dependencies: null, imports: null, prisma: null }],
        ['scripts that call each other', { scripts: { start: CALLS, a: CALLS, b: CALLS } }],
        ['the name of an object function', { scripts: { start: 'npm run constructor' } }],
    ])('package.json with %s can be scanned', async (_name, changes) => {
        const result = await scanWith({ 'package.json': packageWith(changes) });
        expect(result.config.version).toBe(1);
    });

    test.each([
        'null',
        '{"extends":[null,5]}',
        '{"compilerOptions":{"baseUrl":5,"paths":"x"}}',
        '{"compilerOptions":{"paths":{"a":null,"b":[null]}}}',
    ])('tsconfig.json with %s can be scanned', async (content) => {
        const result = await scanWith({ 'tsconfig.json': content });
        expect(result.config.version).toBe(1);
    });

    test.each(['[]', 'null', '5'])(
        'package.json with only %s gives a clear error',
        async (text) => {
            await expect(scanWith({ 'package.json': text })).rejects.toThrow('JSON object');
        },
    );

    test.each([
        ['prisma/schema.prisma', 'datasource '],
        ['prisma/schema.prisma', '\n'],
        ['.env.example', '\n'],
        ['.env.example', ' '],
        ['docker-compose.yml', '\n'],
        ['docker-compose.yml', ' '],
        ['Dockerfile', '\n'],
        ['config/default.yml', ' '],
        ['Procfile', 'web: '],
        ['tsconfig.json', '/*'],
        ['migrations/1.sql', 'create table '],
    ])('%s that repeats %j is read in time', async (file, text) => {
        const started = Date.now();
        await scanWith({ [file]: text.repeat(LARGE / text.length) });
        expect(Date.now() - started).toBeLessThan(MAX_SCAN_MS);
    });
});
