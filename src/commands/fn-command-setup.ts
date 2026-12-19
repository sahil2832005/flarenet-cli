import { Command } from 'commander';
import path from 'node:path';
import pc from 'picocolors';
import { CLAUDE_FILE, writeClaudeRules } from '../utils/fn-util-claude-md.js';
import { errorMessage, exitWithError } from '../utils/fn-util-error.js';
import { isFileInProject } from '../utils/fn-util-safe-file.js';

export const setupCommand = new Command('setup')
    .description(`Add the FlareNet rules to ${CLAUDE_FILE}, which Claude Code reads`)
    .argument('[path]', 'Path to your project', '.')
    .action(runSetup);

async function runSetup(projectPath: string): Promise<void> {
    const resolvedPath = path.resolve(projectPath);
    if (!isFileInProject(resolvedPath, 'package.json')) {
        exitWithError('Setup failed', `No package.json found in ${resolvedPath}`);
    }
    try {
        await writeClaudeRules(resolvedPath);
    } catch (error) {
        exitWithError('Setup failed', errorMessage(error));
    }
    console.log(pc.green(`Updated ${CLAUDE_FILE}. Commit the file.`));
}
