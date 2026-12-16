import { describe, expect, test } from 'vitest';
import type { ScanResult } from '../src/types/fn-type-scan.js';
import { packageWith, scanWith } from './fn-util-project.js';

const dependencies = (names: string[]) => ({
    'package.json': packageWith({
        dependencies: Object.fromEntries(['express', ...names].map((name) => [name, '1'])),
    }),
});
const fieldsOf = ({ questions }: ScanResult) => questions.map(({ field }) => field);

describe('drivers that are not on our lists', () => {
    test('asks about an imported package that looks like a driver', async () => {
        const result = await scanWith({
            ...dependencies(['@databases/pg']),
            'db.js': "require('@databases/pg');",
        });
        expect(fieldsOf(result)).toEqual(['needs.postgres']);
        expect(result.config.needs).toEqual({});
    });

    test.each([
        ['an installed package that no code imports', ['@databases/pg'], {}],
        ['a helper of a driver', ['pg-hstore'], { 'db.js': "require('pg-hstore');" }],
        [
            'a test package',
            ['mongodb-memory-server'],
            { 'db.js': "require('mongodb-memory-server');" },
        ],
    ])('ignores %s', async (_name, names, files) => {
        expect(fieldsOf(await scanWith({ ...dependencies(names), ...files }))).toEqual([]);
    });
});

describe('connection URLs in the .env template', () => {
    test('asks when the code reads a URL that the template sets', async () => {
        const result = await scanWith({
            '.env.example': 'CACHE_URL=redis://localhost:6379\n',
            'cache.js': 'connect(process.env.CACHE_URL);',
        });
        expect(fieldsOf(result)).toEqual(['needs.redis']);
    });

    test('trusts the code over an older template', async () => {
        const result = await scanWith({
            '.env.example': 'DATABASE_URL=mysql://user:pass@localhost/app\n',
            'db.js': "require('pg');\nconnect(process.env.DATABASE_URL);",
        });
        expect(Object.keys(result.config.needs)).toEqual(['postgres']);
        expect(fieldsOf(result)).not.toContain('needs.mysql');
    });
});

describe('services in Docker Compose', () => {
    const compose = 'services:\n  cache:\n    image: redis:7\n';

    test('asks when the code reads the URL and a matching package is installed', async () => {
        const result = await scanWith({
            ...dependencies(['redis-om']),
            'docker-compose.yml': compose,
            'cache.js': 'use(process.env.REDIS_HOST);',
        });
        expect(fieldsOf(result)).toEqual(['needs.redis']);
    });

    test.each([
        ['without a variable of the service', { 'docker-compose.yml': compose }],
        [
            'without a package of the service',
            { 'docker-compose.yml': compose, 'cache.js': 'use(process.env.REDIS_HOST);' },
        ],
        [
            'with a variable that any database could use',
            {
                ...dependencies(['pg']),
                'docker-compose.yml': 'services:\n  db:\n    image: mysql:8\n',
                'db.js': "require('pg');\nuse(process.env.DB_HOST);",
            },
        ],
    ])('does not ask %s', async (_name, files) => {
        const result = await scanWith(files);
        expect(fieldsOf(result).filter((field) => field !== 'needs.postgres.env')).toEqual([]);
    });
});

describe('services that FlareNet does not host', () => {
    test.each([
        ['Meilisearch', 'meilisearch'],
        ['Amazon SQS', '@aws-sdk/client-sqs'],
        ['Memcached', 'memjs'],
        ['Pinecone', '@pinecone-database/pinecone'],
    ])('asks whether the user connects their own %s', async (name, module) => {
        const result = await scanWith({ 'search.js': `require('${module}');` });
        expect(fieldsOf(result)).toEqual([`external.${name}`]);
        expect(result.unsupported).toEqual([]);
    });
});
