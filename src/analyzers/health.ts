import path from 'node:path';
import fs from 'fs-extra';
import { glob } from 'glob';
import type { Issue } from '../types.js';

interface CheckResult { issues: Issue[]; passed: string[]; }

const HEALTH_PATTERNS = [
  /['"`]\/health['"`]/,
  /['"`]\/ping['"`]/,
  /['"`]\/status['"`]/,
  /['"`]\/healthz['"`]/,
  /['"`]\/_health['"`]/,
];

export async function checkHealth(projectPath: string): Promise<CheckResult> {
  const files = await glob('**/*.{js,ts,mjs,cjs}', {
    cwd: projectPath,
    ignore: ['node_modules/**', 'dist/**', 'build/**', '.next/**'],
    absolute: true,
  });

  for (const file of files) {
    const content = await fs.readFile(file, 'utf-8');
    if (HEALTH_PATTERNS.some(re => re.test(content))) {
      return { issues: [], passed: ['Health endpoint found'] };
    }
  }

  // Find the most likely server file to suggest where to add it
  const serverFile = await findServerFile(projectPath);

  return {
    issues: [{
      id: 'missing-health-endpoint',
      severity: 'warning',
      title: 'No health endpoint found',
      file: serverFile ?? 'server.js',
      current: 'No GET /health, /ping, or /status route',
      required: 'GET /health → { status: "ok" }',
      fix: `Add a health check route:\n  app.get('/health', (req, res) => res.json({ status: 'ok' }))`,
    }],
    passed: [],
  };
}

async function findServerFile(projectPath: string): Promise<string | null> {
  const candidates = ['server.js', 'server.ts', 'app.js', 'app.ts', 'index.js', 'index.ts', 'src/server.ts', 'src/app.ts', 'src/index.ts'];
  for (const candidate of candidates) {
    if (await fs.pathExists(path.join(projectPath, candidate))) {
      return candidate;
    }
  }
  return null;
}
