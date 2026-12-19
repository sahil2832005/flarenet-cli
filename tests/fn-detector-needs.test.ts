import { describe, expect, test } from 'vitest';
import { packageWith, scanWith } from './fn-util-project.js';

const PRISMA_SCHEMA = `
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}`;

describe('services', () => {
    test('reads the database of Prisma from its schema', async () => {
        const { config } = await scanWith({
            'prisma/schema.prisma': PRISMA_SCHEMA,
            'prisma/migrations/1_init/migration.sql': '',
        });

        expect(config.needs).toEqual({
            postgres: { env: 'DATABASE_URL', evidence: 'prisma/schema.prisma' },
        });
        expect(config.commands.build).toBe('npx prisma generate');
        expect(config.commands.migrate).toBe('npx prisma migrate deploy');
    });

    test.each([
        ['mysql', "const mysql = require('mysql2');", 'DATABASE_URL', 'DATABASE_URL'],
        ['mongodb', "const mongoose = require('mongoose');", 'MONGO_URI', 'MONGODB_URL'],
        ['redis', "const { Queue } = require('bullmq');", 'REDIS_URL', 'REDIS_URL'],
        ['postgres', "const { Pool } = require('pg');", 'DATABASE_URL', 'DATABASE_URL'],
    ])('finds %s through its driver', async (type, code, env, standard) => {
        const { config } = await scanWith({ 'db.js': `${code}\nconnect(process.env.${env});` });
        expect(config.needs).toEqual({ [type]: { env: standard, evidence: 'db.js' } });
    });

    test('uses the database type in the TypeORM settings', async () => {
        const code = "import { DataSource } from 'typeorm';\nnew DataSource({ type: 'mariadb' });";
        const { config } = await scanWith({ 'db.ts': code });
        expect(Object.keys(config.needs)).toEqual(['mysql']);
    });

    test('ignores drivers in tests and local variables from other services', async () => {
        const { config } = await scanWith({
            'tests/db.js': "require('pg');",
            'queue.js': 'send(process.env.AWS_SQS_QUEUE_URL);',
        });
        expect(config.needs).toEqual({});
    });

    test('asks when a driver is installed but not used', async () => {
        const dependencies = { express: '5', redis: '5' };
        const { config, questions } = await scanWith({
            'package.json': packageWith({ dependencies }),
        });
        expect(config.needs).toEqual({});
        expect(questions[0].field).toBe('needs.redis');
    });

    test('asks when a variable selects the database', async () => {
        const dependencies = { express: '5', pg: '8', mysql2: '3' };
        const { config, questions } = await scanWith({
            'package.json': packageWith({ dependencies }),
            'db.js': "require('pg');\nopen(process.env.DB_TYPE);",
        });
        expect(config.needs).toEqual({});
        expect(questions[0].options).toEqual(['postgres', 'mysql']);
    });

    test.each([
        ['MongoDB', { 'db.js': "require('mongoose');" }],
        ['SQLite', { 'db.ts': "import 'typeorm';\nexport const db = { type: 'sqlite' };" }],
        ['Kafka', { 'events.js': "require('kafkajs');" }],
        ['Repositories with several packages', { 'nest-cli.json': '{"monorepo": true}' }],
        [
            'Packages from outside the repository (lib, kit)',
            {
                'package.json': packageWith({
                    dependencies: { express: '5', lib: 'link:../lib', own: 'file:./own' },
                    devDependencies: { kit: 'file:packages/../../kit' },
                }),
            },
        ],
        ['Projects without a web server', { 'index.js': 'console.log(1);' }],
    ])('reports %s as not supported', async (name, files) => {
        expect((await scanWith(files)).unsupported).toContain(name);
    });

    test('accepts a pnpm workspace file for a single package', async () => {
        const { unsupported } = await scanWith({ 'pnpm-workspace.yaml': 'packages:\n  - "."\n' });
        expect(unsupported).toEqual([]);
    });
});

describe('variables', () => {
    test.each([
        ['process.env.API_HOST', 'use(process.env.API_HOST);'],
        ['a destructured variable', 'const { API_HOST } = process.env;'],
        ['an alias of process.env', 'const vars = process.env;\nuse(vars.API_HOST);'],
        ['a helper function', "requireEnv('API_HOST');"],
        ['the NestJS config service', "this.configService.get('API_HOST');"],
        ['a Zod schema', 'z.object({ API_HOST: z.string() }).parse(process.env);'],
        ['a Joi schema', 'Joi.object().keys({ API_HOST: Joi.string().required() });'],
        ['a TypeBox schema', 'Type.Object({ API_HOST: Type.String() });'],
        ['a constant', "const KEYS = { HOST: 'API_HOST' };\nthis.configService.get(KEYS.HOST);"],
    ])('finds a variable read through %s', async (_name, code) => {
        const { config } = await scanWith({ 'config.js': code });
        expect(config.env).toEqual({ API_HOST: { from: 'user' } });
    });

    test.each([
        ['a default value', "use(process.env.LOG_LEVEL || 'info');"],
        ['a default after a call', "use(process.env.LOG_LEVEL?.split(',') ?? []);"],
        ['a Zod default', "z.object({ LOG_LEVEL: z.string().default('info') });"],
        ['a default in a helper call', "readText(process.env, 'LOG_LEVEL', 'info');"],
        [
            'a default in a function that gets the variables',
            "const load = (all = process.env) => readText(all, 'LOG_LEVEL', 'info');",
        ],
        [
            'a default in a schema constant',
            "const level = z.string().default('info');\nz.object({ LOG_LEVEL: level });",
        ],
        [
            'a default from a schema helper',
            'const text = (value) => z.string().default(value);\n' +
                "z.object({ LOG_LEVEL: text('info').max(9) });",
        ],
        ['a Joi key that is not required', 'Joi.object({ LOG_LEVEL: Joi.string() });'],
        ['a comparison', "use(this.configService.get('LOG_LEVEL') === 'debug');"],
        ['a check in a condition', 'if (ready && process.env.LOG_LEVEL) use(1);'],
        [
            'a read that a condition guards',
            'if (process.env.LOG_LEVEL) use(process.env.LOG_LEVEL);',
        ],
    ])('marks a variable with %s as optional', async (_name, code) => {
        const { config } = await scanWith({ 'config.js': code });
        expect(config.env).toEqual({ LOG_LEVEL: { from: 'user', optional: true } });
    });

    test.each([
        ['a check that stops the app', "if (!process.env.API_HOST) throw new Error('API_HOST');"],
        ['a helper call without a default', "readText(process.env, 'API_HOST', { trim: true });"],
        [
            'a schema helper without its default',
            'const text = (value) => z.string().default(value);\nz.object({ API_HOST: text() });',
        ],
        ['a config call inside a condition', "if (ready) use(this.configService.get('API_HOST'));"],
    ])('keeps a variable required with %s', async (_name, code) => {
        const { config } = await scanWith({ 'config.js': code });
        expect(config.env).toEqual({ API_HOST: { from: 'user' } });
    });

    test('does not ask about a name that the caller of a helper gives', async () => {
        const { questions } = await scanWith({
            'config.js':
                'const read = (env, name) => env[name];\n' +
                "const load = (env = process.env) => read(env, 'API_HOST');",
        });
        expect(questions).toEqual([]);
    });

    test('separates secrets of the app from keys of other services', async () => {
        const names = ['JWT_SECRET', 'STRIPE_SECRET_KEY', 'GOOGLE_CLIENT_SECRET', 'ENCRYPTION_KEY'];
        const code = names.map((name) => `use(process.env.${name});`).join('\n');
        const { config } = await scanWith({ 'config.js': code });

        expect(config.env).toEqual({
            ENCRYPTION_KEY: { from: 'user' },
            GOOGLE_CLIENT_SECRET: { from: 'user' },
            JWT_SECRET: { from: 'generated' },
            STRIPE_SECRET_KEY: { from: 'user' },
        });
    });

    test('adds the secret that an auth library reads by itself', async () => {
        const code = (options: string) =>
            `const { betterAuth } = require('better-auth');\nbetterAuth(${options});`;
        const { config } = await scanWith({ 'auth.js': code('{}') });
        expect(config.env).toEqual({ BETTER_AUTH_SECRET: { from: 'generated' } });

        const passed = await scanWith({ 'auth.js': code('{ secret: getSecret() }') });
        expect(passed.config.env).toEqual({});
    });

    test('asks about variables that only the template lists', async () => {
        const { questions } = await scanWith({ '.env.example': 'PORT=\nOLD_KEY=\n' });
        expect(questions).toMatchObject([{ field: 'env', options: ['OLD_KEY'] }]);
    });
});

describe('health route', () => {
    const server = (code: string) =>
        `const express = require('express');\nconst app = express();\n${code}\napp.listen(1);`;

    test.each([
        ['a route of the app', server("app.get('/healthz', ok);"), '/healthz'],
        ['a NestJS controller', "@Controller('health')\nclass A { @Get() b() {} }", '/health'],
        ['a Fastify option', "app.register(x, { status: { url: '/health' } });", '/health'],
    ])('finds %s', async (_name, code, path) => {
        const { config, questions } = await scanWith({ 'index.js': null, 'main.ts': code });
        expect(config.health).toBe(path);
        expect(questions).toEqual([]);
    });

    test('adds the prefix of a mounted router', async () => {
        const { config } = await scanWith({
            'index.js': server("app.use('/api', require('./routes/health'));"),
            'routes/health.js':
                "const router = require('express').Router();\nrouter.get('/health', ok);",
        });
        expect(config.health).toBe('/api/health');
    });

    test('does not use a status route of another feature', async () => {
        const { issues } = await scanWith({
            'index.js': server("app.get('/api/auth/status', ok);"),
        });
        expect(issues.map(({ rule }) => rule)).toContain(4);
    });
});
