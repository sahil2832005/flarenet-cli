import { Ajv } from 'ajv';
import { describe, expect, test } from 'vitest';
import schema from '../src/types/flarenet.schema.json';
import type { ScanResult } from '../src/types/fn-type-scan.js';
import { packageWith, SERVER, scanWith } from './fn-util-project.js';

const validate = new Ajv().compile(schema);
const fieldsOf = ({ questions }: ScanResult) => questions.map(({ field }) => field);
const needsOf = ({ config }: ScanResult) => Object.keys(config.needs);

const OLD_NODE = { 'package.json': packageWith({ engines: { node: '16.x' } }) };
const SHARED_URL = {
    'db.js': "require('pg');\nrequire('mysql2');\nuse(process.env.DATABASE_URL);",
};
const UNUSED_DRIVER = {
    'package.json': packageWith({ dependencies: { express: '^5.0.0', pg: '^8.0.0' } }),
};

describe('answers of the user', () => {
    test('close the question and are saved in the config', async () => {
        const result = await scanWith(OLD_NODE, { 'runtime.node': '22' });

        expect(fieldsOf(result)).toEqual([]);
        expect(result.config.runtime.node).toBe('22');
        expect(result.config.answers).toEqual({ 'runtime.node': '22' });
        validate(result.config);
        expect(validate.errors).toBeNull();
    });

    test('leave the question open when the answer is not an option', async () => {
        const result = await scanWith(OLD_NODE, { 'runtime.node': '16' });

        expect(fieldsOf(result)).toEqual(['runtime.node']);
        expect(result.config.answers).toBeUndefined();
    });

    test('are read again from flarenet.json', async () => {
        const saved = JSON.stringify({ answers: { 'runtime.node': '26', health: '/old' } });
        const result = await scanWith({ ...OLD_NODE, 'flarenet.json': saved });

        expect(result.config.runtime.node).toBe('26');
        // The health question is not asked anymore, so its answer is left out.
        expect(result.config.answers).toEqual({ 'runtime.node': '26' });
    });

    test.each([
        ['yes', ['postgres']],
        ['no', []],
    ])('add a service with an unused driver when the answer is %s', async (answer, needs) => {
        const result = await scanWith(UNUSED_DRIVER, { 'needs.postgres': answer });

        expect(fieldsOf(result)).toEqual([]);
        expect(needsOf(result)).toEqual(needs);
    });

    test('keep the database that the user picks', async () => {
        const result = await scanWith(SHARED_URL, { needs: 'mysql' });

        expect(needsOf(result)).toEqual(['mysql']);
        expect(result.config.needs.mysql).toEqual({ env: 'DATABASE_URL', evidence: 'db.js' });
    });

    test.each([
        [
            'SQLite that is more than a local option',
            { 'db.js': "require('pg');\nrequire('sqlite3');\nuse(process.env.DATABASE_URL);" },
            { 'needs.sqlite': 'no' },
            'SQLite',
        ],
        [
            'no own copy of an outside service',
            { 'search.js': "require('meilisearch');" },
            { 'external.Meilisearch': 'no' },
            'Meilisearch',
        ],
    ])('block the project after %s', async (_name, files, answers, blocked) => {
        expect((await scanWith(files)).unsupported).not.toContain(blocked);
        expect((await scanWith(files, answers)).unsupported).toContain(blocked);
    });

    test('ask for a rename of the URL variable that the user picks', async () => {
        const code = "require('pg');\nuse(process.env.PG_URL, process.env.POSTGRES_URL);";
        const result = await scanWith({ 'db.js': code }, { 'needs.postgres.env': 'PG_URL' });

        expect(fieldsOf(result)).not.toContain('needs.postgres.env');
        expect(result.issues.map(({ title }) => title)).toContain(
            'The postgres connection uses PG_URL instead of DATABASE_URL',
        );
    });

    test('add the variables that the user names', async () => {
        const result = await scanWith(
            {
                '.env.example': 'OLD_KEY=\nMAIL_KEY=\n',
                'config.js': 'const key = pick();\nuse(process.env[key]);',
            },
            { env: ['MAIL_KEY'], 'env.dynamic': ['STRIPE_KEY', 'SESSION_SECRET'] },
        );

        expect(fieldsOf(result)).toEqual([]);
        expect(result.config.env).toEqual({
            MAIL_KEY: { from: 'user' },
            SESSION_SECRET: { from: 'generated' },
            STRIPE_KEY: { from: 'user' },
        });
    });

    test.each([
        ['/api/v1/health', '/api/v1/health', [], 'Health route: /api/v1/health'],
        [
            'https://example.com/health',
            '/health',
            ['health'],
            'Health route found, full path not known yet',
        ],
    ])('take a typed health path %s only when it is a path', async (answer, health, open, line) => {
        const files = {
            'index.js': [
                "@Controller('health')\nclass Health { @Get() check() {} }",
                'app.setGlobalPrefix(config.prefix);',
                'app.listen(process.env.PORT);',
            ].join('\n'),
        };
        const result = await scanWith(files, { health: answer });

        expect(result.config.health).toBe(health);
        expect(fieldsOf(result)).toEqual(open);
        expect(result.passed).toContain(line);
    });

    test('make a process the worker', async () => {
        const files = {
            'package.json': packageWith({
                scripts: { start: 'node index.js', cron: 'node jobs/cleanup.js' },
            }),
            'index.js': SERVER,
            'jobs/cleanup.js': 'setInterval(clean, 1000);',
        };
        const result = await scanWith(files, { 'processes.cron': 'worker' });

        expect(fieldsOf(result)).toEqual([]);
        expect(result.config.commands.worker).toBe('node jobs/cleanup.js');
    });
});
