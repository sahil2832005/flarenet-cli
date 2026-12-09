import path from 'node:path';
import fs from 'fs-extra';
import { glob } from 'glob';
import type { Issue } from '../types.js';

interface CheckResult { issues: Issue[]; passed: string[]; }

interface PortMatch {
  pattern: string;
  line: string;
  lineNo: number;
  port: string;
  fix: string;
}

// Patterns that indicate a hardcoded port
const PORT_PATTERNS: Array<{ name: string; re: RegExp; getFix: (port: string) => string }> = [
  {
    // app.listen(3000) or server.listen(8080, ...)
    name: '.listen(PORT)',
    re: /\.listen\(\s*(\d{3,5})\s*[,)]/,
    getFix: (p) => `.listen(process.env.PORT || ${p})`,
  },
  {
    // const PORT = 3000 or let port = 8080 or var PORT = 4000
    name: 'const/let PORT = N',
    re: /(?:const|let|var)\s+[Pp][Oo][Rr][Tt]\s*=\s*(\d{3,5})\b/,
    getFix: (p) => `const PORT = process.env.PORT || ${p}`,
  },
  {
    // app.set('port', 3000) or app.set("port", 8080)
    name: "app.set('port', N)",
    re: /\.set\(\s*['"]port['"]\s*,\s*(\d{3,5})\s*\)/,
    getFix: (p) => `.set('port', process.env.PORT || ${p})`,
  },
  {
    // createServer({ port: 3000 }) or { port: 8080 }
    name: 'port: N (object literal)',
    re: /\bport\s*:\s*(\d{3,5})\b/,
    getFix: (p) => `port: process.env.PORT || ${p}`,
  },
  {
    // PORT=3000 in .env-like assignments inside JS (not .env files)
    name: 'PORT=N assignment',
    re: /\bPORT\s*=\s*(\d{3,5})\b/,
    getFix: (p) => `PORT=\${process.env.PORT || ${p}}`,
  },
];

// Lines that already use process.env.PORT — skip these
const ALREADY_ENV = /process\.env\.PORT/;

// Well-known non-HTTP service ports — these are intentional DB/cache configs, not app servers
const KNOWN_SERVICE_PORTS = new Set([
  '3306', '5432', '5433', '6379', '27017', '27018', '1433', '1521',
  '5984', '9200', '9300', '2181', '2379', '4222', '5672', '15672',
]);

export async function checkPort(projectPath: string, _pkg: Record<string, unknown>): Promise<CheckResult> {
  const files = await glob('**/*.{js,ts,mjs,cjs}', {
    cwd: projectPath,
    ignore: ['node_modules/**', 'dist/**', 'build/**', '.next/**', '**/*.test.*', '**/*.spec.*'],
    absolute: true,
  });

  const findings: Issue[] = [];

  for (const file of files) {
    const content = await fs.readFile(file, 'utf-8');
    const lines = content.split('\n');

    lines.forEach((line, idx) => {
      // Skip comments
      if (line.trim().startsWith('//') || line.trim().startsWith('#')) return;
      // Skip lines that already reference process.env.PORT
      if (ALREADY_ENV.test(line)) return;

      for (const { name, re, getFix } of PORT_PATTERNS) {
        const match = re.exec(line);
        if (match) {
          const port = match[1]!;
          if (KNOWN_SERVICE_PORTS.has(port)) break; // skip DB/cache ports
          const relPath = path.relative(projectPath, file);
          findings.push({
            id: `hardcoded-port-${relPath}-${idx + 1}`,
            severity: 'critical',
            title: 'Hardcoded port number',
            file: relPath,
            line: idx + 1,
            current: line.trim().slice(0, 80),
            required: getFix(port),
            fix: `Replace hardcoded port ${port} with process.env.PORT || ${port}`,
          });
          break; // one finding per line
        }
      }
    });
  }

  if (findings.length === 0) {
    return { issues: [], passed: ['PORT env var used correctly'] };
  }

  return { issues: findings, passed: [] };
}
