import { execa } from 'execa';
import fs from 'fs-extra';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { scanProject } from '../src/scanner/index.js';
import { createProject, packageWith, READY_PACKAGE, scanWith, SERVER } from './fn-util-project.js';

const withStart = (start: string) => ({ 'package.json': packageWith({ scripts: { start } }) });
const withCode = (code: string) => ({ 'extra.js': code });

const withFastify = (host: string) => ({
    'package.json': packageWith({ dependencies: { fastify: '^5.0.0' } }),
    'index.js':
        "const app = require('fastify')();\nconst { HOST, PORT } = process.env;\n" +
        `app.listen({ port: PORT, ${host} });`,
});

describe('rules', () => {
    test('a ready project has no issues and no questions', async () => {
        const result = await scanWith();
        expect(result.issues).toEqual([]);
        expect(result.questions).toEqual([]);
        expect(result.unsupported).toEqual([]);
    });

    test.each([
        [1, 'no lockfile', { 'package-lock.json': null }],
        [1, 'two lockfiles', { 'yarn.lock': '' }],
        [2, 'a missing start script', { 'package.json': packageWith({ scripts: {} }) }],
        [2, 'nodemon', withStart('nodemon index.js')],
        [2, 'a TypeScript loader', withStart('node -r ts-node/register index.ts')],
        [2, 'a start file that does not exist', withStart('node missing.js')],
        [2, 'ts-node in the code', withCode("require('ts-node/register');")],
        [3, 'a fixed port', { 'index.js': 'app.listen(3000);' }],
        [3, 'a custom port variable', { 'index.js': 'app.listen(process.env.APP_PORT);' }],
        [3, 'localhost', { 'index.js': "app.listen(process.env.PORT, 'localhost');" }],
        [
            3,
            'localhost as the default in a config file',
            {
                'index.js': "const c = require('./config');\napp.listen(c.port, c.host);",
                'config.js':
                    "module.exports = { port: process.env.PORT, host: process.env.HOST || '127.0.0.1' };",
            },
        ],
        [
            3,
            'localhost as the default in an environment schema',
            {
                'index.js': "const { env } = require('./env');\napp.listen(env.PORT, env.HOST);",
                'env.js':
                    "exports.env = z.object({ PORT: z.string(), HOST: z.string().default('127.0.0.1') }).parse(process.env);",
            },
        ],
        [3, 'Fastify with a host that can be missing', withFastify('host: process.env.HOST')],
        [3, 'Fastify with a missing host constant', withFastify('host: HOST')],
        [4, 'no health route', { 'index.js': 'app.listen(process.env.PORT);' }],
        [5, 'a default secret', withCode("sign(process.env.JWT_SECRET || 'secret');")],
        [5, 'a password', withCode("const password = 'hunter2-hunter2';")],
        [5, 'an AWS key', withCode("const id = 'AKIAABCDEFGHIJKLMNOP';")],
        [5, 'a database link', withCode("connect('postgres://a:b1c2d3@db.example.com/x');")],
        [5, 'a committed .env file', { '.env': 'API_KEY=abcdef123' }],
        [6, 'a required .env file', withStart('node --env-file=.env index.js')],
        [
            6,
            'an error without a .env file',
            withCode("const r = require('dotenv').config();\nif (r.error) throw r.error;"),
        ],
        [7, 'no SIGTERM handler', { 'index.js': 'app.listen(process.env.PORT);' }],
        [8, 'TypeScript without a build', { 'db.ts': 'export const a: number = 1;' }],
        [9, 'separate database settings', withCode("require('pg');\nuse(process.env.DB_HOST);")],
        [9, 'a driver of one provider', withCode("require('@neondatabase/serverless');")],
        [10, 'a database without migrations', withCode("require('pg');")],
        [
            10,
            'sequelize.sync()',
            withCode("require('sequelize');\nrequire('pg');\nsequelize.sync();"),
        ],
        [
            11,
            'a worker in the web server',
            withCode("const { Worker } = require('bullmq');\nnew Worker('a', run);"),
        ],
        [
            12,
            'sessions in memory',
            withCode("const session = require('express-session');\nsession({ secret });"),
        ],
        [13, 'uploads on disk', withCode("const m = require('multer');\nm({ dest: 'up/' });")],
        [
            13,
            'a file in a public folder',
            withCode(
                "const fs = require('fs');\nconst to = `public/${id}`;\nfs.writeFile(to, data);",
            ),
        ],
        [13, 'a moved upload', withCode("req.files.photo.mv('./uploads/' + name);")],
        [14, 'a cron job', withCode("require('node-cron').schedule('* * * * *', run);")],
        [
            15,
            'Socket.IO without an adapter',
            withCode("const { Server } = require('socket.io');\nnew Server(http);"),
        ],
        [16, 'a large pool', withCode("const m = require('mongoose');\nm.connect(url);")],
    ])('rule %i reports %s', async (rule, _name, files) => {
        const { issues } = await scanWith(files);
        expect(issues.map((issue) => issue.rule)).toContain(rule);
    });

    test.each([
        ['process.exit() in a function', withCode('function stop() {\n  process.exit(1);\n}')],
        ['a shell script', { 'deploy.sh': '#!/bin/bash\nrm -rf /tmp/x\n' }],
        ['a Python helper', { 'tools/report.py': 'print(1)' }],
        ['links in a lockfile', { 'package-lock.json': '{"a":"https://x.io/auth-token-1.2.3"}' }],
        ['a word as password type', withCode("const t = { RESET_PASSWORD: 'resetPassword' };")],
        ['a local database link', withCode("const url = 'postgres://a:b@localhost/x';")],
        ['a port of another service', withCode('const mail = { port: 587 };')],
        ['a password in a test', { 'tests/user.js': "const password = 'hunter2-hunter2';" }],
        ['a .env file without secrets', { '.env': 'LOG_LEVEL=debug' }],
        ['cross-env in the start script', withStart('cross-env NODE_ENV=production node index.js')],
        [
            'an upload in a temporary folder',
            withCode(
                "const fs = require('fs');\nconst dir = `${os.tmpdir()}/uploads`;\n" +
                    'const file = `${dir}/${id}`;\nfs.writeFile(file, data);',
            ),
        ],
        [
            'a file that is not stored',
            withCode("const fs = require('fs');\nfs.writeFile('a.log', x);"),
        ],
        [
            'sessions in Redis',
            withCode("const session = require('express-session');\nsession({ store });"),
        ],
    ])('accepts %s', async (_name, files) => {
        expect((await scanWith(files)).issues).toEqual([]);
    });

    test.each([
        ['in the call', withFastify("host: process.env.HOST || '0.0.0.0'")],
        [
            'in an environment schema',
            {
                ...withFastify("host: require('./env').env.HOST"),
                'env.js':
                    "exports.env = z.object({ PORT: z.string(), HOST: z.string().default('0.0.0.0') }).parse(process.env);",
            },
        ],
    ])('accepts Fastify with a default for the host %s', async (_name, files) => {
        const { issues } = await scanWith(files);
        expect(issues.map(({ rule }) => rule)).not.toContain(3);
    });
});

describe('project files', () => {
    test('skips files that git ignores', async () => {
        const projectPath = await createProject({
            'package.json': JSON.stringify(READY_PACKAGE),
            '.gitignore': '.env\n',
            '.env': 'API_KEY=abcdef123',
        });
        await execa('git', ['init', '-q'], { cwd: projectPath });

        const { issues } = await scanProject(projectPath);
        expect(issues.filter(({ rule }) => rule === 5)).toEqual([]);
    });

    test('skips a file that is deleted but not committed', async () => {
        const projectPath = await createProject({
            'package.json': JSON.stringify(READY_PACKAGE),
            'index.js': SERVER,
            'package-lock.json': '{}',
            'pnpm-lock.yaml': '',
        });
        const git = (...args: string[]) => execa('git', args, { cwd: projectPath });
        await git('init', '-q');
        await git('add', '.');
        await fs.remove(path.join(projectPath, 'pnpm-lock.yaml'));

        const { issues } = await scanProject(projectPath);
        expect(issues.filter(({ rule }) => rule === 1)).toEqual([]);
    });

    test('continues when a file has invalid code', async () => {
        expect((await scanWith({ 'broken.js': 'const = {{{' })).issues).toEqual([]);
    });

    test('rejects a folder without package.json', async () => {
        await expect(scanProject(await createProject())).rejects.toThrow('No package.json found');
    });
});
