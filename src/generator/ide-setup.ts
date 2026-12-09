import path from 'node:path';
import fs from 'fs-extra';

export type IDETarget = 'cursor' | 'claude' | 'copilot' | 'windsurf';

const FLARENET_CONTEXT = `
## FlarNet Deployment Requirements

This project is deployed on FlarNet. Always maintain these rules:

- Server port MUST use \`process.env.PORT\` — never a hardcoded number
- \`package.json\` MUST have a \`scripts.start\` entry
- A health endpoint MUST exist at \`/health\`, \`/ping\`, or \`/status\`
- Secrets and API keys MUST use environment variables — never in source files
- A lockfile (\`package-lock.json\`, \`yarn.lock\`, or \`pnpm-lock.yaml\`) MUST be committed
- Node version MUST be specified in \`engines.node\` or \`.nvmrc\`

Run \`npx flarenet-cli normalize\` at any time to re-check compliance.
`.trim();

export interface SetupResult {
  ide: IDETarget;
  filePath: string;
  created: boolean;
}

export async function setupIDE(projectPath: string, ide: IDETarget): Promise<SetupResult> {
  switch (ide) {
    case 'cursor':   return setupCursor(projectPath);
    case 'claude':   return setupClaudeCode(projectPath);
    case 'copilot':  return setupCopilot(projectPath);
    case 'windsurf': return setupWindsurf(projectPath);
  }
}

async function setupCursor(projectPath: string): Promise<SetupResult> {
  const filePath = path.join(projectPath, '.cursor', 'rules', 'flarenet.mdc');
  await fs.ensureDir(path.dirname(filePath));

  const content = `---
description: FlarNet deployment requirements
alwaysApply: true
---

${FLARENET_CONTEXT}
`;

  await fs.writeFile(filePath, content, 'utf-8');
  return { ide: 'cursor', filePath: path.relative(projectPath, filePath), created: true };
}

async function setupClaudeCode(projectPath: string): Promise<SetupResult> {
  const filePath = path.join(projectPath, 'CLAUDE.md');
  const marker = '<!-- flarenet -->';

  if (await fs.pathExists(filePath)) {
    const existing = await fs.readFile(filePath, 'utf-8');
    if (existing.includes(marker)) {
      // Already set up — replace the section
      const replaced = existing.replace(
        new RegExp(`${marker}[\\s\\S]*?${marker}`),
        `${marker}\n${FLARENET_CONTEXT}\n${marker}`
      );
      await fs.writeFile(filePath, replaced, 'utf-8');
    } else {
      // Append to existing CLAUDE.md
      await fs.appendFile(filePath, `\n\n${marker}\n${FLARENET_CONTEXT}\n${marker}\n`);
    }
  } else {
    await fs.writeFile(filePath, `${marker}\n${FLARENET_CONTEXT}\n${marker}\n`);
  }

  return { ide: 'claude', filePath: 'CLAUDE.md', created: true };
}

async function setupCopilot(projectPath: string): Promise<SetupResult> {
  const filePath = path.join(projectPath, '.github', 'copilot-instructions.md');
  await fs.ensureDir(path.dirname(filePath));

  if (await fs.pathExists(filePath)) {
    const existing = await fs.readFile(filePath, 'utf-8');
    if (!existing.includes('FlarNet')) {
      await fs.appendFile(filePath, `\n\n${FLARENET_CONTEXT}\n`);
    }
  } else {
    await fs.writeFile(filePath, `${FLARENET_CONTEXT}\n`);
  }

  return { ide: 'copilot', filePath: '.github/copilot-instructions.md', created: true };
}

async function setupWindsurf(projectPath: string): Promise<SetupResult> {
  const filePath = path.join(projectPath, '.windsurfrules');

  if (await fs.pathExists(filePath)) {
    const existing = await fs.readFile(filePath, 'utf-8');
    if (!existing.includes('FlarNet')) {
      await fs.appendFile(filePath, `\n\n${FLARENET_CONTEXT}\n`);
    }
  } else {
    await fs.writeFile(filePath, `${FLARENET_CONTEXT}\n`);
  }

  return { ide: 'windsurf', filePath: '.windsurfrules', created: true };
}
