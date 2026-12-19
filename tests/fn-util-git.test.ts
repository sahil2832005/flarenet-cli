import path from 'node:path';
import { execa } from 'execa';
import fs from 'fs-extra';
import { describe, expect, test } from 'vitest';
import { hasUncommittedChanges, runGit } from '../src/utils/fn-util-git.js';
import { PROGRAM_ENV } from '../src/utils/fn-util-program.js';
import { createProject } from './fn-util-project.js';

const PLANTED = 'sh -c "echo ran > planted.txt; cat"';

// A repository with one commit, and settings that make git run a command.
async function createRepository(settings: Record<string, string>): Promise<string> {
    const root = await createProject({ 'index.js': 'a();', '.gitattributes': '*.js filter=x' });
    const git = (...args: string[]) => execa('git', args, { cwd: root });
    await git('init', '-q');
    await git('add', '.');
    await git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first');
    for (const [name, value] of Object.entries(settings)) await git('config', name, value);
    await fs.writeFile(path.join(root, 'index.js'), 'b();');
    return root;
}

describe('git', () => {
    test('finds changes that are not committed', async () => {
        expect(await hasUncommittedChanges(await createRepository({}))).toBe(true);
        expect(await hasUncommittedChanges(await createProject())).toBe(false);
    });

    test.each(['core.fsmonitor', 'filter.x.clean', 'lfs.extension.x.clean'])(
        'never runs %s',
        async (setting) => {
            const root = await createRepository({ [setting]: PLANTED });

            await hasUncommittedChanges(root);
            await runGit(root, ['ls-files', '-z', '--others']);
            expect(await fs.pathExists(path.join(root, 'planted.txt'))).toBe(false);
        },
    );

    // Older versions do not know GIT_NO_LAZY_FETCH, so the test turns it off.
    test('an older git never fetches missing objects, which runs remote.x.uploadpack', async () => {
        const root = await createRepository({
            'remote.x.url': 'file:///none',
            'remote.x.promisor': 'true',
            'remote.x.uploadpack': PLANTED,
        });
        const { stdout: tree } = await execa('git', ['rev-parse', 'HEAD^{tree}'], { cwd: root });
        const object = path.join(root, '.git/objects', tree.slice(0, 2), tree.slice(2));
        await fs.remove(object);

        const env = { ...PROGRAM_ENV, GIT_NO_LAZY_FETCH: '0' };
        const { stderr } = await execa('git', ['status'], { cwd: root, env, reject: false });
        expect(stderr).toContain('not allowed');
        expect(await fs.pathExists(path.join(root, 'planted.txt'))).toBe(false);
    });

    test('skips the check when Git LFS would run a command of the project', async () => {
        const root = await createRepository({ 'lfs.extension.x.clean': PLANTED });
        expect(await hasUncommittedChanges(root)).toBe(false);
    });
});
