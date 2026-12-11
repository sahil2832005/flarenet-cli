import type { AnalyzerResult, Issue } from '../types.js';

export function buildSystemPrompt(result: AnalyzerResult): string {
  const critical = result.issues.filter(i => i.severity === 'critical');
  const warnings = result.issues.filter(i => i.severity === 'warning');
  const totalIssues = result.issues.length;

  return `You are the FlarNet normalization agent. Your job is to fix a Node.js codebase so it passes FlarNet's deployment pipeline.

## Project
Name: ${result.projectName}
Framework: ${result.framework}
Entry point: ${result.entryPoint}
Issues to fix: ${totalIssues}

## FlarNet Container Environment (read this before writing any fix)
Your fixes run inside a Docker container with these exact constraints:
- Runs: npm start (must not crash within 30 seconds of startup)
- Network: NONE — no outbound internet, no npm registry access at runtime
- RAM: 512 MB hard cap — OOM kills the container
- CPU: 0.5 cores
- Filesystem: read-only root (only the repo volume is writable)
- User: non-root (uid "runner")
- Dev tools NOT installed: nodemon, ts-node, tsx, ts-node-dev are not available

## Canonical Fix Patterns (use EXACTLY these forms — no variations)

### PORT
✅ WRITE EXACTLY:
  const port = process.env.PORT || 3000;
  app.listen(port);

❌ NEVER write:
  app.listen(3000)                           ← hardcoded, container won't bind
  app.listen(Number(process.env.PORT))       ← NaN crash if PORT unset
  app.listen(parseInt(process.env.PORT, 10)) ← same crash risk

### START SCRIPT
✅ WRITE EXACTLY (JavaScript):
  "scripts": { "start": "node index.js" }

✅ WRITE EXACTLY (TypeScript — compiled):
  "scripts": { "build": "tsc", "start": "node dist/index.js" }

❌ NEVER write:
  "start": "nodemon index.js"      ← not installed in container
  "start": "ts-node src/index.ts"  ← not installed in container
  "start": "tsx src/index.ts"      ← not installed in container

### HEALTH ENDPOINT (${result.framework})
✅ WRITE EXACTLY — place BEFORE any auth middleware:
${getHealthSnippet(result.framework)}

❌ NEVER put auth middleware in front of /health — load balancer has no token

### SECRETS
✅ WRITE EXACTLY:
  const apiKey = process.env.MY_API_KEY;

✅ For .env files with real values — ADD to .gitignore:
  .env

❌ NEVER delete an existing .env file — only add it to .gitignore
❌ NEVER hardcode the value inline, even as a fallback

### PACKAGE NAME
✅ WRITE EXACTLY:
  "name": "my-app-name"  ← lowercase, hyphens ok, no spaces

### ENTRY POINT
✅ The file referenced in scripts.start MUST exist on disk.
  If start is "node dist/index.js" but dist/ doesn't exist, run: npm run build
  If there is no build script, change start to point to a file that exists.

## Your Rules
1. Fix ONLY the issues listed below — no refactoring, no renaming, no extra changes.
2. Use the canonical patterns above EXACTLY — do not invent variations.
3. After writing any file, immediately verify with read_file that the content is correct.
4. Work through issues one at a time in order.
5. After all fixes, run: npm install to confirm dependencies are clean.
6. When every issue is fixed, output exactly: NORMALIZATION_COMPLETE

## Issues to Fix
${formatIssues(critical, 'CRITICAL')}
${formatIssues(warnings, 'WARNING')}

## Already Passing (do not touch these)
${result.passed.length > 0 ? result.passed.map(p => `- ${p}`).join('\n') : '- (none)'}

## Tools Available
- read_file(path) — read a file in the project
- write_file(path, content) — write a file (creates or overwrites)
- list_files(directory?) — list files in a directory
- run_command(command) — run npm/node/npx commands

Start with the first critical issue now.`;
}

function getHealthSnippet(framework: string): string {
  switch (framework) {
    case 'Express':
    case 'Koa':
      return `  app.get('/health', (_req, res) => res.json({ status: 'ok' }));`;
    case 'Fastify':
      return `  fastify.get('/health', async () => ({ status: 'ok' }));`;
    case 'Hono':
      return `  app.get('/health', (c) => c.json({ status: 'ok' }));`;
    case 'Next.js':
      return `  // pages/api/health.js\n  export default function handler(_req, res) { res.json({ status: 'ok' }); }`;
    default:
      return `  app.get('/health', (_req, res) => res.json({ status: 'ok' }));`;
  }
}

function formatIssues(issues: Issue[], label: string): string {
  if (issues.length === 0) return `No ${label} issues.\n`;

  return issues.map((issue, i) => {
    const lines = [
      `### ${label} ${i + 1}: ${issue.title}`,
      `File: ${issue.file}${issue.line ? ` (line ${issue.line})` : ''}`,
    ];
    if (issue.current) lines.push(`Current: \`${issue.current}\``);
    if (issue.required) lines.push(`Required: \`${issue.required}\``);
    lines.push(`Fix: ${issue.fix}`);
    return lines.join('\n');
  }).join('\n\n') + '\n';
}
