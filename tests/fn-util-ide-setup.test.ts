import path from 'node:path';
import fs from 'fs-extra';
import { describe, expect, test } from 'vitest';
import { IDE_CONFIG, IDE_TARGETS, setupIDE } from '../src/utils/fn-util-ide-setup.js';
import { createProject } from './fn-util-project.js';

const HEADING = '## FlareNet Deployment Requirements';

describe('setupIDE', () => {
    test.each(IDE_TARGETS)('adds the rules for %s once', async (ide) => {
        const root = await createProject();
        await setupIDE(root, ide);
        await setupIDE(root, ide);

        const content = await fs.readFile(path.join(root, IDE_CONFIG[ide].file), 'utf-8');
        expect(content.split(HEADING)).toHaveLength(2);
    });

    test.each(['claude', 'copilot', 'windsurf'] as const)(
        'keeps the existing instructions for %s',
        async (ide) => {
            const { file } = IDE_CONFIG[ide];
            const root = await createProject({ [file]: 'My own rules' });
            await setupIDE(root, ide);

            const content = await fs.readFile(path.join(root, file), 'utf-8');
            expect(content).toContain('My own rules');
            expect(content).toContain(HEADING);
        },
    );

    test.each(['claude', 'copilot', 'windsurf'] as const)(
        'replaces older rules for %s',
        async (ide) => {
            const { file } = IDE_CONFIG[ide];
            const old = '<!-- flarenet -->\nOld rules\n<!-- flarenet -->';
            const root = await createProject({ [file]: `Mine\n\n${old}\n` });
            await setupIDE(root, ide);

            const content = await fs.readFile(path.join(root, file), 'utf-8');
            expect(content).not.toContain('Old rules');
            expect(content).toContain('Mine');
            expect(content).toContain('DATABASE_URL');
        },
    );
});
