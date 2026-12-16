import { describe, expect, test } from 'vitest';
import type { ScanResult } from '../src/types/fn-type-scan.js';
import { scanWith } from './fn-util-project.js';

const PRISMA_SCHEMA = (name: string) =>
    `datasource db {\n  provider = "postgresql"\n  url      = env("${name}")\n}`;

const renames = ({ issues }: ScanResult) =>
    issues.filter(({ id }) => id.startsWith('connection-name')).map(({ title }) => title);

const dynamicReads = ({ questions }: ScanResult) =>
    questions.find(({ field }) => field === 'env.dynamic')?.options ?? [];

describe('variables of the services that FlareNet creates', () => {
    test.each([
        ['postgres', "require('pg');\nconnect(process.env.DB_URL);", 'DB_URL', 'DATABASE_URL'],
        [
            'mongodb',
            "require('mongoose');\nconnect(process.env.MONGO_URI);",
            'MONGO_URI',
            'MONGODB_URL',
        ],
        ['redis', "require('ioredis');\nconnect(process.env.REDIS_URI);", 'REDIS_URI', 'REDIS_URL'],
    ])('asks to rename the %s variable to the standard name', async (type, code, from, to) => {
        const result = await scanWith({ 'db.js': code });

        expect(renames(result)).toEqual([`The ${type} connection uses ${from} instead of ${to}`]);
        expect(result.config.needs).toEqual({ [type]: { env: to, evidence: 'db.js' } });
    });

    test('accepts the standard name', async () => {
        const result = await scanWith({
            'db.js': "require('pg');\nconnect(process.env.DATABASE_URL);",
        });
        expect(renames(result)).toEqual([]);
    });

    test('points a Prisma rename to the schema', async () => {
        const { issues } = await scanWith({
            'prisma/schema.prisma': PRISMA_SCHEMA('POSTGRES_PRISMA_URL'),
            'prisma/migrations/1_init/migration.sql': '',
        });
        const issue = issues.find(({ id }) => id === 'connection-name-postgres');

        expect(issue).toMatchObject({
            file: 'prisma/schema.prisma',
            current: 'env("POSTGRES_PRISMA_URL")',
            required: 'env("DATABASE_URL")',
        });
    });

    test('gives MySQL its own name next to PostgreSQL', async () => {
        const { config } = await scanWith({
            'db.js':
                "require('pg');\nrequire('mysql2');\nuse(process.env.PG_URL, process.env.MY_URL);",
        });
        expect(config.needs.postgres?.env).toBe('DATABASE_URL');
        expect(config.needs.mysql?.env).toBe('MYSQL_URL');
    });

    test('does not list the service variable as a user variable', async () => {
        const { config } = await scanWith({
            'db.js': "require('pg');\nconnect(process.env.DB_URL);",
        });
        expect(config.env).toEqual({});
    });

    test('never renames business variables', async () => {
        const { config, issues } = await scanWith({
            'pay.js': 'use(process.env.STRIPE_SECRET_KEY, process.env.MAILGUN_DOMAIN);',
        });
        expect(config.env).toEqual({
            MAILGUN_DOMAIN: { from: 'user' },
            STRIPE_SECRET_KEY: { from: 'user' },
        });
        expect(issues).toEqual([]);
    });
});

describe('variables with names built at runtime', () => {
    test.each([
        ['a computed name', 'use(process.env[`${provider}_API_KEY`]);'],
        ['a name in a variable', 'const key = pick();\nuse(process.env[key]);'],
        ['a list of all names', "Object.keys(process.env).filter((name) => name.startsWith('A'));"],
        ['a loop over all names', 'for (const name in process.env) use(name);'],
        ['a copy of all variables', 'const copy = { ...process.env };'],
    ])('reports %s', async (_name, code) => {
        const [location] = dynamicReads(await scanWith({ 'config.js': code }));
        expect(location).toMatch(/^config\.js:\d+$/);
    });

    test.each([
        [
            'a list checked with filter()',
            "const required = ['API_KEY', 'API_HOST'];\nrequired.filter((key) => !process.env[key]);",
        ],
        [
            'a list with optional parts',
            "const required = ['API_KEY', ...(prod ? ['API_HOST'] : [])];\n" +
                'required.forEach((key) => use(process.env[key]));',
        ],
        [
            'a list checked in a loop',
            "for (const key of ['API_KEY', 'API_HOST']) {\n  if (!process.env[key]) throw 1;\n}",
        ],
    ])('reads the names of %s', async (_name, code) => {
        const result = await scanWith({ 'config.js': code });
        expect(Object.keys(result.config.env)).toEqual(['API_HOST', 'API_KEY']);
        expect(dynamicReads(result)).toEqual([]);
    });

    test('trusts a helper function that is called with names', async () => {
        const code = "function getEnv(name) {\n  return process.env[name];\n}\ngetEnv('API_KEY');";
        const result = await scanWith({ 'config.js': code });
        expect(Object.keys(result.config.env)).toEqual(['API_KEY']);
        expect(dynamicReads(result)).toEqual([]);
    });

    test.each([
        ['a known name in brackets', "use(process.env['API_KEY']);"],
        ['all variables for a child process', "spawn('node', [], { env: { ...process.env } });"],
        ['all variables for a schema', 'schema.parse({ ...process.env });'],
        ['an assignment', 'process.env[key] = value;'],
    ])('does not report %s', async (_name, code) => {
        expect(dynamicReads(await scanWith({ 'config.js': code }))).toEqual([]);
    });
});
