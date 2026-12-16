import { describe, expect, test } from 'vitest';
import type { ScanResult } from '../src/types/fn-type-scan.js';
import { packageWith, SERVER, scanWith } from './fn-util-project.js';

const MONGO_JOB =
    "const mongoose = require('mongoose');\nmongoose.connect(process.env.MONGODB_URL);";

const withScripts = (scripts: Record<string, string>) => ({
    'package.json': packageWith({ scripts: { start: 'node index.js', ...scripts } }),
});
const fieldsOf = ({ questions }: ScanResult) => questions.map(({ field }) => field);

describe('processes of the app', () => {
    test('asks about a script that runs another process', async () => {
        const result = await scanWith({
            ...withScripts({ cron: 'node jobs/cleanup.js' }),
            'index.js': SERVER,
            'jobs/cleanup.js': MONGO_JOB,
        });

        expect(fieldsOf(result)).toEqual(['needs.mongodb', 'processes.cron']);
        expect(result.config.needs).toEqual({});
    });

    test('creates a service that a worker uses', async () => {
        const { config } = await scanWith({
            ...withScripts({ queue: 'node jobs/queue.js' }),
            'jobs/queue.js': MONGO_JOB,
        });
        expect(Object.keys(config.needs)).toEqual(['mongodb']);
    });

    test('follows a file in a folder that is usually skipped', async () => {
        const { config } = await scanWith({
            ...withScripts({ worker: 'node scripts/worker.js' }),
            'scripts/worker.js': "require('./db');",
            'scripts/db.js': MONGO_JOB,
        });
        expect(config.commands.worker).toBe('node scripts/worker.js');
        expect(Object.keys(config.needs)).toEqual(['mongodb']);
    });

    test('ignores scripts for development and one-off tasks', async () => {
        const result = await scanWith(
            withScripts({
                dev: 'node --watch index.js',
                seed: 'node seed.js',
                'db:reset': 'node reset.js',
                'copy:assets': 'node copy.js',
            }),
        );
        expect(fieldsOf(result)).toEqual([]);
    });

    test('marks the variables of a side script as optional', async () => {
        const { config } = await scanWith({
            ...withScripts({ sync: 'node tools/sync.js' }),
            'index.js': SERVER,
            'tools/sync.js': 'send(process.env.SYNC_TOKEN);',
        });
        expect(config.env).toEqual({ SYNC_TOKEN: { from: 'user', optional: true } });
    });
});

describe('other places that start processes', () => {
    test.each([
        [
            'a worker thread',
            "const { Worker } = require('worker_threads');\nnew Worker('./job.js');",
        ],
        [
            'a worker thread with a joined path',
            "const { Worker } = require('node:worker_threads');\n" +
                "new Worker(path.join(__dirname, 'job.js'));",
        ],
        ['a child process', "const { fork } = require('child_process');\nfork('./job.js');"],
    ])('follows the file of %s', async (_name, code) => {
        const { config } = await scanWith({
            'index.js': `${SERVER}\n${code}`,
            'job.js': MONGO_JOB,
        });
        expect(Object.keys(config.needs)).toEqual(['mongodb']);
    });

    test('reads every file when a thread starts a file by a computed name', async () => {
        const { config } = await scanWith({
            'index.js':
                `${SERVER}\nconst { Worker } = require('worker_threads');\n` +
                'for (const file of names) new Worker(path.join(__dirname, file));',
            'jobs/one.js': MONGO_JOB,
        });
        expect(Object.keys(config.needs)).toEqual(['mongodb']);
    });

    test('reads the worker and the migration of a Procfile', async () => {
        const { config } = await scanWith({
            Procfile:
                'web: node index.js\nworker: node worker.js\nrelease: npx prisma migrate deploy\n',
            'worker.js': "require('pg');\nuse(process.env.DATABASE_URL);",
        });
        expect(config.commands.worker).toBe('node worker.js');
        expect(config.commands.migrate).toBe('npx prisma migrate deploy');
        expect(Object.keys(config.needs)).toEqual(['postgres']);
    });

    test('follows the script of a PM2 file', async () => {
        const { config } = await scanWith({
            'package.json': packageWith({ scripts: { start: 'pm2-runtime ecosystem.config.js' } }),
            'ecosystem.config.js': "module.exports = { apps: [{ script: './server/app.js' }] };",
            'index.js': null,
            'server/app.js': `${MONGO_JOB}\napp.listen(process.env.PORT);`,
        });
        expect(Object.keys(config.needs)).toEqual(['mongodb']);
    });

    test('follows the command of a Dockerfile', async () => {
        const { config } = await scanWith({
            'package.json': packageWith({ scripts: {} }),
            Dockerfile: 'FROM node:24\nCMD ["node", "server/main.js"]\n',
            'index.js': null,
            'server/main.js': `${MONGO_JOB}\napp.listen(process.env.PORT);`,
        });
        expect(Object.keys(config.needs)).toEqual(['mongodb']);
    });

    test('follows a file that the start command preloads', async () => {
        const { config } = await scanWith({
            ...withScripts({ start: 'node -r ./tracing.js index.js' }),
            'tracing.js': 'init(process.env.OTEL_ENDPOINT);',
        });
        expect(Object.keys(config.env)).toEqual(['OTEL_ENDPOINT']);
    });
});
