import type { CheckResult, Issue } from '../types/fn-type-analyzer.js';
import { failed, passed } from '../utils/fn-util-check-result.js';
import { listFiles, readFiles, SOURCE_FILES, TEST_FILES } from '../utils/fn-util-files.js';

interface DangerPattern {
    name: string;
    re: RegExp;
    fix: string;
}

// Keep in sync with astDangerPatterns in the backend's validators.go.
const DANGER_PATTERNS: DangerPattern[] = [
    {
        name: 'process.exit() at module level',
        re: /^process\.exit\(/,
        fix:
            'Move process.exit() inside a function or event handler ' +
            '(e.g. process.on("SIGTERM", () => process.exit(0))). ' +
            'Top-level process.exit() crashes Container 2 immediately on startup.',
    },
    {
        name: '__dirname path traversal (3+ levels up)',
        re: /__dirname.*\.\.(\/\.\.){2,}/,
        fix:
            'Remove deep __dirname-based path traversal. ' +
            'Use paths relative to the project root instead.',
    },
    {
        name: 'require() from /etc/ path',
        re: /require\s*\(\s*['"]\/etc\//,
        fix:
            'Remove require() calls loading from /etc/. ' +
            'These are blocked by the FlareNet seccomp profile and will crash your app.',
    },
    {
        name: 'setInterval with 0ms delay',
        re: /setInterval\s*\([^,]+,\s*0\s*\)/,
        fix:
            'Replace setInterval(fn, 0) with a minimum delay (e.g. setInterval(fn, 10)). ' +
            'A 0ms interval is a tight infinite loop that will exhaust ' +
            'the 512MB container memory cap.',
    },
];

/** Finds source lines that crash or escape the FlareNet container. */
export async function checkAstDanger(projectPath: string): Promise<CheckResult> {
    const paths = await listFiles(projectPath, SOURCE_FILES, { ignore: TEST_FILES });
    const files = await readFiles(projectPath, paths);
    const issues = files.flatMap((file) =>
        file.content
            .split('\n')
            .flatMap((line, index) => checkLine(file.path, line.trim(), index + 1)),
    );

    return issues.length > 0 ? failed(...issues) : passed('No dangerous AST patterns detected');
}

function checkLine(filePath: string, line: string, lineNumber: number): Issue[] {
    if (line.startsWith('//') || line.startsWith('*')) return [];

    const danger = DANGER_PATTERNS.find(({ re }) => re.test(line));
    if (!danger) return [];

    return [
        {
            id: `ast-${filePath}-${lineNumber}-${danger.name.replace(/\s+/g, '-').toLowerCase()}`,
            severity: 'critical',
            title: `Dangerous pattern: ${danger.name}`,
            file: filePath,
            line: lineNumber,
            current: line.slice(0, 100),
            required: 'Remove or rewrite this pattern',
            fix: danger.fix,
        },
    ];
}
