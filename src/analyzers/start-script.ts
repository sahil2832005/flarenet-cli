import type { Issue } from '../types.js';

interface CheckResult { issues: Issue[]; passed: string[]; }

// Dev tools that Container 2 won't have — it only has the production node_modules
// and runs npm start with network=none, so these will crash immediately.
const FORBIDDEN_RUNNERS = ['nodemon', 'ts-node', 'tsx', 'ts-node-dev', 'ts-node-esm'];

export async function checkStartScript(_projectPath: string, pkg: Record<string, unknown>): Promise<CheckResult> {
  const scripts = pkg.scripts as Record<string, string> | undefined;

  if (!scripts?.start) {
    const main = (pkg.main as string) ?? 'index.js';
    return {
      issues: [{
        id: 'missing-start-script',
        severity: 'critical',
        title: 'Missing start script',
        file: 'package.json',
        current: 'No "start" script in scripts field',
        required: `"start": "node ${main}"`,
        fix: `Add to package.json scripts: "start": "node ${main}"`,
      }],
      passed: [],
    };
  }

  // Check for dev tools in the start script — these are not installed in Container 2
  const startCmd = scripts.start.trim();
  const forbiddenRunner = FORBIDDEN_RUNNERS.find(r => startCmd.startsWith(r) || startCmd.includes(` ${r} `));
  if (forbiddenRunner) {
    const main = (pkg.main as string) ?? 'index.js';
    const isTypeScript = forbiddenRunner.includes('ts-node') || forbiddenRunner === 'tsx';
    const suggestion = isTypeScript
      ? `"start": "node dist/${main.replace(/\.ts$/, '.js')}"  (build first with tsc)`
      : `"start": "node ${main}"`;
    return {
      issues: [{
        id: 'dev-tool-in-start-script',
        severity: 'critical',
        title: `Dev tool in start script: "${forbiddenRunner}"`,
        file: 'package.json',
        current: `"start": "${startCmd}"`,
        required: suggestion,
        fix: `FlarNet Container 2 runs npm start with no dev tools installed. Replace "${forbiddenRunner}" with "node". ${isTypeScript ? 'Compile TypeScript first with tsc and point start at the dist/ output.' : ''}`,
      }],
      passed: [],
    };
  }

  return {
    issues: [],
    passed: [`Start script: "${startCmd}"`],
  };
}
