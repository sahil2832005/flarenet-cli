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

const MARKER = '<!-- flarenet -->';

const FLARENET_CONTEXT = `
## FlareNet Deployment Requirements

This project is hosted on FlareNet. Keep these rules when you change the code:

- \`scripts.start\` in \`package.json\` runs the app with \`node\`. No nodemon, ts-node or tsx.
- The server listens on \`process.env.PORT\` and host \`0.0.0.0\`.
- A health route returns 200 without a login.
- Settings come from environment variables. The app starts without a \`.env\` file.
- No secrets in the code, including default values for secrets.
- On \`SIGTERM\`, the app finishes open requests and exits.
- Services use these variables: PostgreSQL \`DATABASE_URL\`, MySQL \`DATABASE_URL\`
  (\`MYSQL_URL\` next to PostgreSQL), MongoDB \`MONGODB_URL\`, Redis \`REDIS_URL\`.
- A \`migrate\` script creates the tables. \`start\` does not change them.
- Background jobs run in a \`worker\` script, not in the web server.
- To run more than one copy: no sessions in memory, no uploads on local disk, no scheduled
  jobs in the web server, a shared Socket.IO adapter, and a limit on the database pool.

Do not edit \`flarenet.json\` by hand. After a change, run \`npx flarenet-cli scan\` to check
the project and \`npx flarenet-cli normalize\` to update the file.
`.trim();

const CURSOR_RULE = `---
description: FlareNet deployment requirements
alwaysApply: true
---

${FLARENET_CONTEXT}
`;

/** Adds the FlareNet rules to the instruction file of an IDE, or updates them. */
export async function setupIDE(projectPath: string, ide: IDETarget): Promise<void> {
    const filePath = path.join(projectPath, IDE_CONFIG[ide].file);
    await fs.ensureDir(path.dirname(filePath));

    if (ide === 'cursor') return fs.writeFile(filePath, CURSOR_RULE, 'utf-8');
    return writeSection(filePath);
}

// The markers let a later run replace the rules and keep the rest of the file.
async function writeSection(filePath: string): Promise<void> {
    const section = `${MARKER}\n${FLARENET_CONTEXT}\n${MARKER}`;

    if (!(await fs.pathExists(filePath))) {
        return fs.writeFile(filePath, `${section}\n`, 'utf-8');
    }

    const existing = await fs.readFile(filePath, 'utf-8');
    if (!existing.includes(MARKER)) {
        return fs.appendFile(filePath, `\n\n${section}\n`);
    }

    const oldSection = new RegExp(`${MARKER}[\\s\\S]*?${MARKER}`);
    return fs.writeFile(filePath, existing.replace(oldSection, section), 'utf-8');
}
