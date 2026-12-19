import * as p from '@clack/prompts';
import { Command } from 'commander';
import pc from 'picocolors';
import {
    checkClaudeCode,
    INSTALL_COMMAND,
    loginClaudeCode,
    type ClaudeCodeStatus,
} from '../agent/fn-agent-claude-code.js';
import { showBanner } from '../ui/fn-ui-banner.js';
import { isInteractive } from '../utils/fn-util-terminal.js';

export const connectCommand = new Command('connect')
    .description('Connect Claude Code, which normalize uses to fix and check a project')
    .action(runConnect);

async function runConnect(): Promise<void> {
    showBanner();
    p.intro(pc.dim('Claude Code for normalize'));

    const status = await connectClaudeCode(await checkClaudeCode());
    if (!status.loggedIn) {
        p.outro(pc.yellow('Claude Code is not connected, so normalize cannot fix or check.'));
        process.exitCode = 1;
        return;
    }
    p.outro(pc.green('Ready. Run flarenet normalize in your project.'));
}

// Installs nothing: the user runs the official installer, and the CLI runs the login.
async function connectClaudeCode(status: ClaudeCodeStatus): Promise<ClaudeCodeStatus> {
    if (!status.command) {
        p.log.warn('Claude Code is not installed.');
        p.log.message(`Install it with:  ${pc.cyan(INSTALL_COMMAND)}\nThen run: flarenet connect`);
        return status;
    }
    if (status.loggedIn) {
        p.log.success(`Claude Code is connected${planOf(status)}.`);
        return status;
    }

    p.log.warn('Claude Code is installed, but not logged in.');
    if (!isInteractive()) {
        p.log.message(`Log in with:  ${pc.cyan('claude auth login')}`);
        return status;
    }
    const login = await p.confirm({ message: 'Log in to Claude Code now?' });
    if (login !== true || !(await loginClaudeCode(status.command))) return status;

    const after = await checkClaudeCode();
    if (after.loggedIn) p.log.success(`Claude Code is connected${planOf(after)}.`);
    return after;
}

function planOf({ plan }: ClaudeCodeStatus): string {
    return plan ? ` (${plan} plan)` : '';
}
