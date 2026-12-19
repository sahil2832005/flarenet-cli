import * as p from '@clack/prompts';
import { Command } from 'commander';
import pc from 'picocolors';
import {
    accountOf,
    checkClaudeCode,
    INSTALL_COMMAND,
    MIN_CLAUDE_CODE,
} from '../agent/fn-agent-claude-code.js';
import { showBanner } from '../ui/fn-ui-banner.js';

export const connectCommand = new Command('connect')
    .description('Check that Claude Code is ready for normalize')
    .action(runConnect);

// Only checks. The user installs Claude Code and signs in to it outside the CLI.
async function runConnect(): Promise<void> {
    showBanner();
    p.intro(pc.dim('Claude Code for normalize'));

    const status = await checkClaudeCode();
    if (status.loggedIn) {
        p.log.success(`Claude Code is ready. It runs on ${accountOf(status)}.`);
        p.outro(pc.green('Run flarenet normalize in your project.'));
        return;
    }
    if (status.outdated) {
        p.log.warn(`Claude Code is too old. The CLI needs ${MIN_CLAUDE_CODE} or later.`);
        p.log.message(`Update it with: ${pc.cyan('claude update')}`);
    } else if (status.command) {
        p.log.warn('Claude Code is installed, but you are not signed in.');
        p.log.message(`Open it with ${pc.cyan('claude')} and sign in there.`);
    } else {
        p.log.warn('Claude Code is not installed.');
        p.log.message(`Install it with:  ${pc.cyan(INSTALL_COMMAND)}\nThen open it and sign in.`);
    }
    p.outro(pc.yellow('Then run flarenet connect again.'));
    process.exitCode = 1;
}
