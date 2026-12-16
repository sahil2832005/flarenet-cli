import type { Issue, IssueSeverity, ScanResult } from '../types/fn-type-scan.js';

const EXPRESS_HEALTH = "app.get('/health', (_req, res) => res.json({ status: 'ok' }));";

const HEALTH_ROUTES: Record<string, string> = {
    Fastify: "fastify.get('/health', async () => ({ status: 'ok' }));",
    Hono: "app.get('/health', (c) => c.json({ status: 'ok' }));",
    Koa: `app.use(async (ctx, next) => {
    if (ctx.path !== '/health') return next();
    ctx.body = { status: 'ok' };
  });`,
    'Next.js': `// pages/api/health.js
  export default function handler(_req, res) {
    res.json({ status: 'ok' });
  }`,
};

/** Builds the instructions for the agent from the issues of a project. */
export function buildSystemPrompt(result: ScanResult): string {
    const { projectName, framework, config, issues, passed } = result;

    return `You are the FlareNet normalization agent.
Fix a Node.js codebase so that it passes the FlareNet deployment checks.

## Project
Name: ${projectName}
Framework: ${framework}
Start command: ${config.commands.start ?? 'none'}
Issues to fix: ${issues.length}

## Container
FlareNet tests the app in a container with these limits:
- Command: npm start. The app must still run after 15 seconds.
- Network: none.
- Memory: 512 MB. CPU: 0.5 cores.
- Filesystem: read-only.
- User: not root.
- Not installed: nodemon, ts-node, tsx, ts-node-dev.

## Fix patterns
Use these forms exactly.

### Port
Use:
  const port = process.env.PORT || 3000;
  app.listen(port);
Do not use:
  app.listen(3000)
  app.listen(Number(process.env.PORT))
  app.listen(parseInt(process.env.PORT, 10))

### Start script
Use for JavaScript:
  "scripts": { "start": "node index.js" }
Use for TypeScript:
  "scripts": { "build": "tsc", "start": "node dist/index.js" }
Do not use nodemon, ts-node or tsx in the start script.

### Health route
Use, before any auth middleware:
  ${HEALTH_ROUTES[framework] ?? EXPRESS_HEALTH}

### Secrets
Use:
  const apiKey = process.env.MY_API_KEY;
Do not hardcode a value, even as a fallback.
Add .env files with real values to .gitignore. Do not delete them.

### Shutdown
Use, after the server starts:
  process.on('SIGTERM', () => {
    server.close(() => process.exit(0));
  });
Close the database connections before process.exit.

### Service connections
FlareNet creates these services and sets their URL. Read exactly these names:
  PostgreSQL: process.env.DATABASE_URL
  MySQL: process.env.DATABASE_URL (process.env.MYSQL_URL when the app also uses PostgreSQL)
  MongoDB: process.env.MONGODB_URL
  Redis: process.env.REDIS_URL
Replace separate host, port, user and password settings with the URL.
Rename the variable in .env.example too.

### Other variables
Do not rename any other variable. The user enters their values, such as API keys.

## Rules
1. Fix only the issues listed below. Do not refactor or rename anything.
2. Use the fix patterns above without variations.
3. Read each file again after you write it, and check the content.
4. Fix the issues one at a time, in order.
5. After all fixes, run: npm install
6. When every issue is fixed, output exactly: NORMALIZATION_COMPLETE

## Issues
${formatIssues(issues, 'critical')}

${formatIssues(issues, 'scaling')}

## Passed checks
Do not change these.
${passed.map((message) => `- ${message}`).join('\n') || '- None'}

Start with the first critical issue.`;
}

function formatIssues(issues: Issue[], severity: IssueSeverity): string {
    const matches = issues.filter((issue) => issue.severity === severity);
    if (matches.length === 0) return `No ${severity} issues.`;

    return matches
        .map((issue, index) => formatIssue(issue, `${severity} ${index + 1}`))
        .join('\n\n');
}

function formatIssue(issue: Issue, label: string): string {
    const location = issue.line ? `${issue.file} (line ${issue.line})` : issue.file;

    return [
        `### ${label}: ${issue.title}`,
        `File: ${location}`,
        `Current: ${issue.current}`,
        `Required: ${issue.required}`,
        `Fix: ${issue.fix}`,
    ].join('\n');
}
