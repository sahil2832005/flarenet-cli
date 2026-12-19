import { describe, expect, test } from 'vitest';
import { packageWith, scanWith, SERVER } from './fn-util-project.js';

const SERVER_TS = SERVER.replace(
    "const express = require('express');",
    "import express from 'express';",
);

// A TypeScript app that tsc builds to dist/ and node starts from there.
function typescriptApp(options: {
    tsconfig: object;
    type?: string;
    build?: string;
    imports?: string;
}) {
    const { tsconfig, type, build = 'tsc', imports = "import './routes';" } = options;
    return {
        'package.json': packageWith({
            ...(type && { type }),
            scripts: { build, start: 'node dist/index.js' },
        }),
        'tsconfig.json': JSON.stringify(tsconfig),
        'index.js': null,
        'src/index.ts': `${imports}\n${SERVER_TS}`,
        'src/routes.ts': 'export const routes = [];',
        'src/routes.js': null,
    };
}

const outputOf = async (files: Record<string, string | null>) => {
    const result = await scanWith(files);
    return {
        issue: result.issues.find(({ id }) => id === 'esm-import-without-extension'),
        passed: result.passed.find((message) => message.startsWith('Build output')),
    };
};

describe('build output', () => {
    test.each([
        ['ES modules without a type', { module: 'ESNext', moduleResolution: 'node' }, undefined],
        ['NodeNext with type module', { module: 'NodeNext' }, 'module'],
        ['a modern target without a module', { target: 'ES2022' }, undefined],
    ])('finds imports that node cannot load: %s', async (_label, compilerOptions, type) => {
        const { issue } = await outputOf(typescriptApp({ tsconfig: { compilerOptions }, type }));

        expect(issue?.severity).toBe('critical');
        expect(issue?.file).toBe('src/index.ts');
        expect(issue?.files).toEqual(['src/index.ts']);
        expect(issue?.current).toContain('"./routes"');
    });

    test.each([
        ['CommonJS', { module: 'CommonJS' }, undefined, 'CommonJS'],
        ['NodeNext without a type', { module: 'NodeNext' }, undefined, 'CommonJS'],
        ['no module and no target', {}, undefined, 'CommonJS'],
    ])('passes %s output', async (_label, compilerOptions, type, format) => {
        const { issue, passed } = await outputOf(
            typescriptApp({ tsconfig: { compilerOptions }, type }),
        );

        expect(issue).toBeUndefined();
        expect(passed).toBe(`Build output runs in Node (${format})`);
    });

    test('passes ES modules whose imports have the file name', async () => {
        const files = typescriptApp({
            tsconfig: { compilerOptions: { module: 'NodeNext' } },
            type: 'module',
            imports: "import './routes.js';",
        });

        expect((await outputOf(files)).passed).toBe('Build output runs in Node (ES modules)');
    });

    test('passes when tsc-alias adds the file names', async () => {
        const files = typescriptApp({
            tsconfig: { compilerOptions: { module: 'ESNext' } },
            build: 'tsc && tsc-alias -f',
        });

        expect((await outputOf(files)).issue).toBeUndefined();
    });

    test.each([
        ['a bundler builds the code', { compilerOptions: { module: 'ESNext' } }, 'tsup'],
        ['tsconfig.json extends a package', { extends: '@tsconfig/node22/tsconfig.json' }, 'tsc'],
    ])('does not check when %s', async (_label, tsconfig, build) => {
        const { issue, passed } = await outputOf(typescriptApp({ tsconfig, build }));

        expect(issue).toBeUndefined();
        expect(passed).toBeUndefined();
    });
});
