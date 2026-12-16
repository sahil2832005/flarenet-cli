import fs from 'fs-extra';
import path from 'node:path';

export type IDETarget = 'cursor' | 'claude' | 'copilot' | 'windsurf';

export const IDE_CONFIG: Record<IDETarget, { label: string; file: string }> = {
    cursor: { label: 'Cursor', file: '.cursor/rules/flarenet.mdc' },
    claude: { label: 'Claude Code', file: 'CLAUDE.md' },
    copilot: { label: 'GitHub Copilot', file: '.github/copilot-instructions.md' },
    windsurf: { label: 'Windsurf', file: '.windsurfrules' },
};

export const IDE_TARGETS = Object.keys(IDE_CONFIG) as IDETarget[];

const CLAUDE_MARKER = '<!-- flarenet -->';

const FLARENET_CONTEXT = `
## FlareNet Deployment Requirements

This project is deployed on FlareNet. Always maintain these rules:

- Server port MUST use \`process.env.PORT\`, never a hardcoded number
- \`package.json\` MUST have a \`scripts.start\` entry
- A health endpoint MUST exist at \`/health\`, \`/ping\`, or \`/status\`
- Secrets and API keys MUST use environment variables, never source files
- A lockfile (\`package-lock.json\`, \`yarn.lock\`, or \`pnpm-lock.yaml\`) MUST be committed
- The server MUST finish open requests and exit on \`SIGTERM\`
- Databases and Redis MUST be read from one URL variable, such as \`DATABASE_URL\`
- Sessions, uploads and scheduled jobs MUST NOT depend on a single server

Run \`npx flarenet-cli scan\` at any time to check the project.
`.trim();

const CURSOR_RULE = `---
description: FlareNet deployment requirements
alwaysApply: true
---

${FLARENET_CONTEXT}
`;

/** Adds the FlareNet rules to the instruction file of an IDE. */
export async function setupIDE(projectPath: string, ide: IDETarget): Promise<void> {
    const filePath = path.join(projectPath, IDE_CONFIG[ide].file);
    await fs.ensureDir(path.dirname(filePath));

    switch (ide) {
        case 'cursor':
            return fs.writeFile(filePath, CURSOR_RULE, 'utf-8');
        case 'claude':
            return writeClaudeSection(filePath);
        case 'copilot':
        case 'windsurf':
            return appendContext(filePath);
    }
}

async function writeClaudeSection(filePath: string): Promise<void> {
    const section = `${CLAUDE_MARKER}\n${FLARENET_CONTEXT}\n${CLAUDE_MARKER}`;

    if (!(await fs.pathExists(filePath))) {
        return fs.writeFile(filePath, `${section}\n`, 'utf-8');
    }

    const existing = await fs.readFile(filePath, 'utf-8');
    if (!existing.includes(CLAUDE_MARKER)) {
        return fs.appendFile(filePath, `\n\n${section}\n`);
    }

    const oldSection = new RegExp(`${CLAUDE_MARKER}[\\s\\S]*?${CLAUDE_MARKER}`);
    return fs.writeFile(filePath, existing.replace(oldSection, section), 'utf-8');
}

async function appendContext(filePath: string): Promise<void> {
    if (!(await fs.pathExists(filePath))) {
        return fs.writeFile(filePath, `${FLARENET_CONTEXT}\n`, 'utf-8');
    }

    const existing = await fs.readFile(filePath, 'utf-8');
    if (!existing.includes('FlareNet')) {
        await fs.appendFile(filePath, `\n\n${FLARENET_CONTEXT}\n`);
    }
}
