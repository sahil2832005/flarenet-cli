import { describe, expect, test } from 'vitest';
import { scanProject } from '../src/scanner/index.js';
import { findEnvUpdate } from '../src/utils/fn-util-env-files.js';
import { takeSnapshot } from '../src/utils/fn-util-snapshot.js';
import { createProject, READY_PACKAGE, scanWith, SERVER } from './fn-util-project.js';

const OLD_CODE = "connect(process.env.SMTP_ADDRESS, process.env.LEVEL || 'info');";
const NEW_CODE = "connect(process.env.MAIL_HOST, process.env.COLOR || 'red');";

// Compares a project with the same project after a fix that renamed a variable.
async function updateFor(files: Record<string, string>) {
    const root = await createProject({
        'package.json': JSON.stringify(READY_PACKAGE),
        'package-lock.json': '{}',
        'index.js': `${SERVER}\n${OLD_CODE}`,
        ...files,
    });
    return findEnvUpdate(
        await takeSnapshot(root),
        await scanProject(root),
        await scanWith({ 'index.js': `${SERVER}\n${NEW_CODE}` }),
    );
}

describe('environment files after a fix', () => {
    test('names the files that still set the old variable, without their values', async () => {
        const update = await updateFor({
            '.env': 'SMTP_ADDRESS=hidden-value',
            '.env.test': 'OTHER_SMTP_ADDRESS_2=1',
            '.github/workflows/ci.yml': 'env:\n  SMTP_ADDRESS: localhost',
            'docs.md': 'SMTP_ADDRESS',
        });

        expect(update).toEqual({
            files: ['.env', '.github/workflows/ci.yml'],
            added: ['MAIL_HOST'],
            removed: ['LEVEL', 'SMTP_ADDRESS'],
        });
    });

    test('names a .env file that does not have the new variable', async () => {
        expect((await updateFor({ '.env': 'DEBUG=1' }))?.files).toEqual(['.env']);
    });

    test('says nothing when no file needs an update', async () => {
        expect(await updateFor({})).toBeNull();
        expect(await updateFor({ '.env': 'MAIL_HOST=a' })).toBeNull();
    });
});
