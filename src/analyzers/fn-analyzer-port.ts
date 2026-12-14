import type { CheckResult, Issue } from '../types/fn-type-analyzer.js';
import { failed, passed } from '../utils/fn-util-check-result.js';
import { listFiles, readFiles, SOURCE_FILES, TEST_FILES } from '../utils/fn-util-files.js';

interface PortPattern {
    re: RegExp;
    getFix: (port: string) => string;
}

const PORT_PATTERNS: PortPattern[] = [
    {
        re: /\.listen\(\s*(\d{3,5})\s*[,)]/,
        getFix: (port) => `.listen(process.env.PORT || ${port})`,
    },
    {
        re: /(?:const|let|var)\s+[Pp][Oo][Rr][Tt]\s*=\s*(\d{3,5})\b/,
        getFix: (port) => `const PORT = process.env.PORT || ${port}`,
    },
    {
        re: /\.set\(\s*['"]port['"]\s*,\s*(\d{3,5})\s*\)/,
        getFix: (port) => `.set('port', process.env.PORT || ${port})`,
    },
    {
        re: /\bport\s*:\s*(\d{3,5})\b/,
        getFix: (port) => `port: process.env.PORT || ${port}`,
    },
    {
        re: /\bPORT\s*=\s*(\d{3,5})\b/,
        getFix: (port) => `PORT=\${process.env.PORT || ${port}}`,
    },
];

const USES_ENV_PORT = /process\.env\.PORT/;

// Default ports of databases, caches and brokers, not of web servers.
const SERVICE_PORTS =
    '1433 1521 2181 2379 3306 4222 5432 5433 5672 5984 6379 9200 9300 15672 27017 27018'.split(' ');

/** Finds server ports that are hardcoded instead of read from PORT. */
export async function checkPort(projectPath: string): Promise<CheckResult> {
    const paths = await listFiles(projectPath, SOURCE_FILES, { ignore: TEST_FILES });
    const files = await readFiles(projectPath, paths);
    const issues = files.flatMap((file) =>
        file.content
            .split('\n')
            .flatMap((line, index) => checkLine(file.path, line.trim(), index + 1)),
    );

    return issues.length > 0 ? failed(...issues) : passed('PORT env var used correctly');
}

function checkLine(filePath: string, line: string, lineNumber: number): Issue[] {
    if (line.startsWith('//') || line.startsWith('#') || USES_ENV_PORT.test(line)) return [];

    const pattern = PORT_PATTERNS.find(({ re }) => re.test(line));
    const port = pattern?.re.exec(line)?.[1];
    if (!pattern || !port || SERVICE_PORTS.includes(port)) return [];

    return [
        {
            id: `hardcoded-port-${filePath}-${lineNumber}`,
            severity: 'critical',
            title: 'Hardcoded port number',
            file: filePath,
            line: lineNumber,
            current: line.slice(0, 80),
            required: pattern.getFix(port),
            fix: `Replace hardcoded port ${port} with process.env.PORT || ${port}`,
        },
    ];
}
