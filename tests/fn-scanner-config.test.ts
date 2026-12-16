import { Ajv } from 'ajv';
import { describe, expect, test } from 'vitest';
import schema from '../src/types/flarenet.schema.json';
import { packageWith, scanWith } from './fn-util-project.js';

const validate = new Ajv().compile(schema);

describe('flarenet.json content', () => {
    test('follows the FlareNet format', async () => {
        const { config } = await scanWith({
            'package.json': packageWith({
                scripts: {
                    build: 'tsc',
                    start: 'node dist/index.js',
                    worker: 'node dist/worker.js',
                    migrate: 'node-pg-migrate up',
                },
                engines: { node: '22.x' },
            }),
            'db.js': "require('pg');\nuse(process.env.DATABASE_URL, process.env.JWT_SECRET);",
        });

        validate(config);
        expect(validate.errors).toBeNull();
        expect(config).toEqual({
            version: 1,
            runtime: { node: '22', packageManager: 'npm' },
            commands: {
                build: 'npm run build',
                start: 'node dist/index.js',
                worker: 'node dist/worker.js',
                migrate: 'npm run migrate',
            },
            health: '/health',
            needs: { postgres: { env: 'DATABASE_URL', evidence: 'db.js' } },
            env: { JWT_SECRET: { from: 'generated' } },
        });
    });

    test.each([
        ['an exact version', '22.11.0', '22'],
        ['a minimum version', '>=12', '24'],
        ['the newest version', '^26.1.0', '26'],
    ])('runs %s on a supported Node.js version', async (_name, node, expected) => {
        const { config } = await scanWith({ 'package.json': packageWith({ engines: { node } }) });
        expect(config.runtime.node).toBe(expected);
    });

    test('asks when the Node.js version is not supported', async () => {
        const files = { 'package.json': packageWith({ engines: { node: '16.x' } }) };
        expect((await scanWith(files)).questions[0].field).toBe('runtime.node');
    });

    test('uses the production start script of NestJS', async () => {
        const scripts = {
            build: 'nest build',
            start: 'nest start',
            'start:prod': 'node dist/main',
        };
        const { config } = await scanWith({ 'package.json': packageWith({ scripts }) });
        expect(config.commands.start).toBe('node dist/main');
    });
});

describe('files that the app loads', () => {
    const start = (file: string) => ({
        'package.json': packageWith({ scripts: { start: `node ${file}`, build: 'tsc' } }),
        'index.js': null,
    });
    const read = (name: string) => `use(process.env.${name});`;

    test('ignores files that the app does not import', async () => {
        const { config } = await scanWith({
            'index.js': "require('./used');\napp.listen(process.env.PORT);",
            'used.js': read('USED'),
            'tools/load-test.js': read('UNUSED'),
        });
        expect(Object.keys(config.env)).toEqual(['USED']);
    });

    test.each([
        ['a relative path with a .js ending', './config.js', {}],
        ['a tsconfig alias', '@app/config', { paths: { '@app/*': ['./src/*'] } }],
        ['a tsconfig base folder', 'src/config', { baseUrl: './' }],
    ])('follows %s', async (_name, module, compilerOptions) => {
        const { config } = await scanWith({
            ...start('dist/main.js'),
            'tsconfig.json': `{ /* settings */ "compilerOptions": ${JSON.stringify(compilerOptions)}, }`,
            'src/main.ts': `import '${module}';\napp.listen(process.env.PORT);`,
            'src/config.ts': read('USED'),
            'src/load-test.ts': read('UNUSED'),
        });
        expect(Object.keys(config.env)).toEqual(['USED']);
    });

    test.each([
        ['a folder is loaded by name', 'require(name);\napp.listen(process.env.PORT);'],
        ['an import cannot be found', "require('@unknown/extra');\napp.listen(process.env.PORT);"],
    ])('reads every file when %s', async (_name, code) => {
        const { config } = await scanWith({ 'index.js': code, 'plugins/extra.js': read('EXTRA') });
        expect(Object.keys(config.env)).toEqual(['EXTRA']);
    });
});
