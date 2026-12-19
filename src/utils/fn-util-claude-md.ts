import fs from 'fs-extra';
import path from 'node:path';
import { refuseLink, writeInProject } from './fn-util-safe-file.js';

/** The file that Claude Code reads for the rules of a project. */
export const CLAUDE_FILE = 'CLAUDE.md';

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

Do not edit \`flarenet.json\` by hand. After a change, run \`flarenet scan\` to check the
project and \`flarenet normalize\` to update the file.
`.trim();

/**
 * Adds the FlareNet rules to CLAUDE.md, or updates them.
 * The markers let a later run replace the rules and keep the rest of the file.
 */
export async function writeClaudeRules(projectPath: string): Promise<void> {
    await refuseLink(projectPath, CLAUDE_FILE);
    const filePath = path.join(projectPath, CLAUDE_FILE);
    const existing = (await fs.pathExists(filePath)) ? await fs.readFile(filePath, 'utf-8') : '';
    await writeInProject(projectPath, CLAUDE_FILE, withRules(existing));
}

function withRules(existing: string): string {
    const section = `${MARKER}\n${FLARENET_CONTEXT}\n${MARKER}`;
    if (!existing) return `${section}\n`;
    if (!existing.includes(MARKER)) return `${existing}\n\n${section}\n`;
    return existing.replace(new RegExp(`${MARKER}[\\s\\S]*?${MARKER}`), section);
}
