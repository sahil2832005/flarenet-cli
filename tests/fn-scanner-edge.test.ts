import { describe, expect, test } from 'vitest';
import { scanProject } from '../src/scanner/index.js';
import type { ScanResult } from '../src/types/fn-type-scan.js';
import { findConfigBlocker } from '../src/utils/fn-util-flarenet-file.js';
import { createProject, packageWith, SERVER, scanWith } from './fn-util-project.js';

type Files = Record<string, string | null>;
type Case = [name: string, files: Files, read: (result: ScanResult) => unknown, expected: unknown];

const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);
const START = 'app.listen(process.env.PORT);\n';
const rulesOf = ({ issues }: ScanResult) => issues.map(({ rule }) => rule);
const needsOf = ({ config }: ScanResult) => Object.keys(config.needs);
const fieldsOf = ({ questions }: ScanResult) => questions.map(({ field }) => field);
const envOf = (name: string) => (result: ScanResult) => result.config.env[name];

// Code in a file that the server loads.
const code = (content: string): Files => ({ 'extra.js': content });
const typescript = (files: Files): Files => ({
    'package.json': packageWith({ scripts: { start: 'node dist/index.js', build: 'tsc' } }),
    'index.js': null,
    ...files,
});
const start = (script: string, changes = {}): Files => ({
    'package.json': packageWith({ scripts: { start: script }, ...changes }),
});
const prisma = (schema: string, folder = 'prisma'): Files => ({
    [`${folder}/schema.prisma`]: schema,
    [`${folder}/migrations/1_init/migration.sql`]: '',
});

const services: Case[] = [
    [
        'a commented line in a Prisma schema',
        prisma('datasource db {\n  // provider = "mysql"\n  provider = "postgresql"\n}'),
        needsOf,
        ['postgres'],
    ],
    [
        'a Prisma URL in prisma.config.ts',
        {
            ...prisma('datasource db {\n  provider = "postgresql"\n}'),
            'prisma.config.ts': "export default { datasource: { url: env('DATABASE_URL') } };",
        },
        ({ config }) => config.needs.postgres?.env,
        'DATABASE_URL',
    ],
    [
        'a type import of a driver',
        typescript({ 'index.ts': `import { type Pool } from 'pg';\n${START}` }),
        needsOf,
        [],
    ],
    ['a commented driver', code("// require('pg');"), needsOf, []],
    ['a Fastify plugin', code("require('@fastify/mongodb');"), needsOf, ['mongodb']],
    [
        'two databases with their own URL',
        code("require('pg');\nrequire('mysql2');\nuse(process.env.PG_URL, process.env.MYSQL_URL);"),
        needsOf,
        ['postgres', 'mysql'],
    ],
    [
        'two databases with the same URL',
        code("require('pg');\nrequire('mysql2');\nuse(process.env.DATABASE_URL);"),
        (result) => [needsOf(result), fieldsOf(result)],
        [[], ['needs']],
    ],
    [
        'SQLite as a local option',
        code(
            "require(process.env.DATABASE_URL ? 'pg' : 'x');\nrequire('pg');\nrequire('sqlite3');",
        ),
        (result) => [result.unsupported, fieldsOf(result)],
        [[], ['needs.sqlite']],
    ],
    [
        'a database that only Docker Compose has',
        { 'docker-compose.yml': 'services:\n  db:\n    image: postgres' },
        needsOf,
        [],
    ],
    [
        'a driver in a nested package',
        { 'web/package.json': '{}', 'web/app.js': "require('mongoose');" },
        needsOf,
        [],
    ],
];

const variables: Case[] = [
    ['an "in" check', code("'KEY' in process.env;"), envOf('KEY'), { from: 'user' }],
    ['a required check', code('if (!process.env.KEY) throw 1;'), envOf('KEY'), { from: 'user' }],
    [
        'a conditional default',
        code("use(process.env.KEY ? process.env.KEY : 'x');"),
        envOf('KEY'),
        { from: 'user', optional: true },
    ],
    [
        'an assigned default',
        code("process.env.KEY ??= 'x';"),
        envOf('KEY'),
        { from: 'user', optional: true },
    ],
    ['a lowercase name', code('use(process.env.api_host);'), envOf('api_host'), { from: 'user' }],
    ['a name in a comment', code('// process.env.KEY'), envOf('KEY'), undefined],
    [
        'a secret of a payment provider',
        code('use(process.env.VNPAY_HASH_SECRET);'),
        envOf('VNPAY_HASH_SECRET'),
        { from: 'user' },
    ],
    [
        'a file behind an export',
        {
            'index.js': `require('./config');\n${START}`,
            'config/index.js': "export { default as a } from './a';\nexport * from './b';",
            'config/a.js': 'export default process.env.FIRST;',
            'config/b.js': 'export const b = process.env.SECOND;',
        },
        ({ config }) => Object.keys(config.env),
        ['FIRST', 'SECOND'],
    ],
    [
        'files that import each other',
        { 'a.js': "require('./b');", 'b.js': "require('./a');\nuse(process.env.KEY);" },
        envOf('KEY'),
        { from: 'user' },
    ],
    [
        'a source folder named build',
        { 'src/build/tool.js': 'use(process.env.KEY);' },
        envOf('KEY'),
        { from: 'user' },
    ],
];

const commands: Case[] = [
    ['"node ." with main', start('node .', { main: 'index.js' }), rulesOf, []],
    ['a file without an ending', start('node index'), rulesOf, []],
    ['a variable before node', start('NODE_ENV=production node index.js'), rulesOf, []],
    ['pm2', start('pm2-runtime start ecosystem.config.js'), rulesOf, [2]],
    [
        'a migration before the start',
        {
            ...start('prisma migrate deploy && node index.js'),
            ...prisma('datasource db {\n  provider = "mysql"\n  url = env("DATABASE_URL")\n}'),
        },
        (result) => [result.config.commands.start, rulesOf(result)],
        ['node index.js', [10]],
    ],
    [
        'a worker with its own script',
        {
            'package.json': packageWith({
                scripts: { start: 'node index.js', worker: 'node worker.js' },
            }),
            'worker.js':
                "const { Worker } = require('bullmq');\nnew Worker(process.env.REDIS_URL);",
        },
        (result) => [result.config.commands.worker, rulesOf(result)],
        ['node worker.js', []],
    ],
    ['a queue without a worker', code("new (require('bullmq').Queue)();"), rulesOf, [9]],
    ['a worker thread', code("new (require('worker_threads').Worker)('./a.js');"), rulesOf, []],
];

const server = (port: string) =>
    `app.get('/health', ok);\napp.listen(${port});\nprocess.on('SIGTERM', stop);`;

const routes: Case[] = [
    ['a port as text', { 'index.js': server("'8080'") }, rulesOf, [3]],
    ['a converted port', { 'index.js': server('parseInt(process.env.PORT, 10)') }, rulesOf, []],
    [
        'a port from a config file',
        {
            'index.js': `require('./config');\n${server('config.port')}`,
            'config.js': 'process.env.PORT;',
        },
        rulesOf,
        [],
    ],
    [
        'a router in the same file',
        {
            'index.js':
                "const router = express.Router();\nrouter.get('/health', ok);\n" +
                `app.use('/api', router);\n${START}`,
        },
        ({ config }) => config.health,
        '/api/health',
    ],
    [
        'a path in a constant',
        {
            'index.js': `require('./paths');\napp.get(ROUTES.HEALTH, ok);\n${START}`,
            'paths.js': "const ROUTES = { HEALTH: '/api/health' };",
        },
        ({ config }) => config.health,
        '/api/health',
    ],
    [
        'a simple route before a readiness route',
        { 'index.js': `app.get('/health/ready', ok);\napp.get('/health', ok);\n${START}` },
        ({ config }) => config.health,
        '/health',
    ],
    [
        'a router that is mounted on the health path',
        {
            'index.js': `app.use('/health', require('./health'));\n${START}`,
            'health.js': "const router = express.Router();\nrouter.get('/live', ok);",
        },
        ({ config }) => config.health,
        '/health/live',
    ],
    [
        'a route with a chained method',
        {
            'index.js': `app.use('/health', require('./health'));\n${START}`,
            'health.js': "const router = express.Router();\nrouter.route('/').get(ok);",
        },
        (result) => [result.config.health, fieldsOf(result)],
        ['/health', []],
    ],
    [
        'a route on the app that loads the other routes',
        {
            'index.js': `const { build } = require('./app');\nbuild().listen(process.env.PORT);`,
            'app.js':
                "const fastify = require('fastify');\nconst autoload = require('@fastify/autoload');\n" +
                "const app = fastify({}).withTypeProvider();\napp.get('/health', ok);\n" +
                "app.register(autoload, { dir: 'routes' });\nexports.build = () => app;",
        },
        (result) => [result.config.health, fieldsOf(result)],
        ['/health', []],
    ],
    [
        'a route in a file that a loader loads',
        {
            'index.js': `app.register(require('@fastify/autoload'), { dir: 'routes' });\n${START}`,
            'routes/health.js': "module.exports = async (app) => app.get('/health', ok);",
        },
        fieldsOf,
        ['health'],
    ],
    [
        'middleware that only skips the route',
        { 'index.js': `if (req.path === '/health') next();\n${START}` },
        (result) => rulesOf(result).includes(4),
        true,
    ],
];

const unusual: Case[] = [
    [
        'a framework that only the code names',
        code("const { NestFactory } = require('@nestjs/core');"),
        ({ framework }) => framework,
        'NestJS',
    ],
    ['invalid code', code('const = {{{'), rulesOf, []],
    ['a very long expression', code(`x = 'a'${" + 'a'".repeat(6000)};`), rulesOf, []],
    ['deep brackets', code(`x = ${'('.repeat(1500)}1${')'.repeat(1500)};`), rulesOf, []],
    ['a byte order mark', { 'package.json': `${BYTE_ORDER_MARK}${packageWith({})}` }, rulesOf, []],
    ['an error message', code("const e = { password: 'Use 8 characters' };"), rulesOf, []],
    ['a validation rule', code("const rules = { password: 'min:8|max:20' };"), rulesOf, []],
];

describe.each([
    ['services', services],
    ['variables', variables],
    ['commands', commands],
    ['routes', routes],
    ['unusual code', unusual],
])('%s', (_group, cases) => {
    test.each(cases)('%s', async (_name, files, read, expected) => {
        expect(read(await scanWith(files))).toEqual(expected);
    });
});

test('explains that package.json is not valid', async () => {
    await expect(scanWith({ 'package.json': '{ name: ' })).rejects.toThrow('not valid JSON');
});

describe('files with a syntax error', () => {
    test('reports a file that the app loads', async () => {
        const result = await scanWith({ 'routes.js': 'const app = express(;' });

        expect(result.unreadable).toEqual([
            { file: 'routes.js', line: 1, reason: expect.stringContaining('Unexpected token') },
        ]);
        expect(findConfigBlocker(result)).toContain('syntax');
    });

    test('ignores a file that nothing loads', async () => {
        const projectPath = await createProject({
            'package.json': packageWith({}),
            'package-lock.json': '{}',
            'index.js': SERVER,
            'old.js': 'const x = (;',
        });
        expect((await scanProject(projectPath)).unreadable).toEqual([]);
    });
});
