import path from 'node:path';
import fs from 'fs-extra';
import { describe, expect, test } from 'vitest';
import { CLAUDE_FILE, writeClaudeRules } from '../src/utils/fn-util-claude-md.js';
import { createProject } from './fn-util-project.js';

const HEADING = '## FlareNet Deployment Requirements';

// Writes the rules and returns the content of CLAUDE.md.
async function rulesAfter(files: Record<string, string>, runs = 1): Promise<string> {
    const root = await createProject(files);
    for (let run = 0; run < runs; run++) await writeClaudeRules(root);
    return fs.readFile(path.join(root, CLAUDE_FILE), 'utf-8');
}

describe('rules in CLAUDE.md', () => {
    test('are added once', async () => {
        expect((await rulesAfter({}, 2)).split(HEADING)).toHaveLength(2);
    });

    test('keep the instructions of the user', async () => {
        const content = await rulesAfter({ [CLAUDE_FILE]: 'My own rules' });
        expect(content).toContain('My own rules');
        expect(content).toContain(HEADING);
    });

    test('replace older rules', async () => {
        const old = '<!-- flarenet -->\nOld rules\n<!-- flarenet -->';
        const content = await rulesAfter({ [CLAUDE_FILE]: `Mine\n\n${old}\n` });
        expect(content).not.toContain('Old rules');
        expect(content).toContain('Mine');
        expect(content).toContain('DATABASE_URL');
    });
});
