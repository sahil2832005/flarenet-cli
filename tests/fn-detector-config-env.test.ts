import { describe, expect, test } from 'vitest';
import { packageWith, scanWith } from './fn-util-project.js';

const withDependencies = (names: string[]) => ({
    'package.json': packageWith({
        dependencies: Object.fromEntries(['express', ...names].map((name) => [name, '1'])),
    }),
});

describe('the config package', () => {
    const files = {
        ...withDependencies(['config']),
        'settings.js': "const config = require('config');\nconfig.get('mail.key');",
        'config/custom-environment-variables.json': JSON.stringify({
            mail: { key: 'MAIL_API_KEY', from: { __name: 'MAIL_FROM', __format: 'json' } },
            log: { level: 'LOG_LEVEL' },
        }),
        'config/default.json': JSON.stringify({ log: { level: 'info' } }),
    };

    test('reads the variables of custom-environment-variables.json', async () => {
        const { config } = await scanWith(files);
        expect(config.env).toEqual({
            LOG_LEVEL: { from: 'user', optional: true },
            MAIL_API_KEY: { from: 'user' },
            MAIL_FROM: { from: 'user' },
        });
    });

    test('reads the YAML version of the file', async () => {
        const { config } = await scanWith({
            ...withDependencies(['config']),
            'settings.js': "require('config');",
            'config/custom-environment-variables.yaml': 'mail:\n  key: MAIL_API_KEY\n',
        });
        expect(Object.keys(config.env)).toEqual(['MAIL_API_KEY']);
    });

    test('reports a settings file that people create by hand', async () => {
        const { issues } = await scanWith({
            ...withDependencies(['config']),
            'settings.js': "require('config');",
            'config/production.json.template': '{}',
        });
        expect(issues.map(({ id }) => id)).toEqual(['missing-config-file']);
    });

    test('treats config/... as a folder of the app when the package is not installed', async () => {
        const { issues } = await scanWith({ 'settings.js': "require('config/database');" });
        expect(issues).toEqual([]);
    });

    test('ignores the file when the app does not use the package', async () => {
        const { config } = await scanWith({
            'config/custom-environment-variables.json': JSON.stringify({ key: 'MAIL_API_KEY' }),
        });
        expect(config.env).toEqual({});
    });
});

describe('convict', () => {
    test('reads the variables of the schema', async () => {
        const { config } = await scanWith({
            'settings.js': [
                "const convict = require('convict');",
                'convict({',
                "  host: { doc: 'Mail host', format: String, default: 'smtp.local', env: 'MAIL_HOST' },",
                "  key: { doc: 'Mail key', format: String, default: '', env: 'MAIL_API_KEY' },",
                "  token: { format: String, default: null, env: 'MAIL_TOKEN' },",
                '});',
            ].join('\n'),
        });
        expect(config.env).toEqual({
            MAIL_API_KEY: { from: 'user' },
            MAIL_HOST: { from: 'user', optional: true },
            MAIL_TOKEN: { from: 'user' },
        });
    });
});

describe('settings files with ${NAME}', () => {
    const settings = 'mail:\n  key: ${MAIL_API_KEY}\n  level: ${LOG_LEVEL:-info}\n';

    test('reads a file that the app loads', async () => {
        const { config } = await scanWith({
            'settings.js': "load(readFileSync('config/app.yaml', 'utf8'));",
            'config/app.yaml': settings,
        });
        expect(config.env).toEqual({
            LOG_LEVEL: { from: 'user', optional: true },
            MAIL_API_KEY: { from: 'user' },
        });
    });

    test.each([
        ['a Docker Compose file', 'docker-compose.yml'],
        ['a CI workflow', '.github/workflows/ci.yml'],
        ['a file that no code names', 'config/unused.yaml'],
    ])('ignores %s', async (_name, file) => {
        const { config } = await scanWith({ [file]: settings });
        expect(config.env).toEqual({});
    });
});
