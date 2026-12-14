import type { CheckResult, Issue } from '../types/fn-type-analyzer.js';
import { failed, passed } from '../utils/fn-util-check-result.js';
import { listFiles, readFiles, TEST_FILES } from '../utils/fn-util-files.js';

const CONFIG_AND_SOURCE_FILES = '**/*.{js,ts,mjs,cjs,json,yaml,yml}';
const MAX_LINE_PREVIEW = 80;

const SECRET_FORMATS = [
    { name: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/ },
    { name: 'GitHub token', re: /\bgh[pousr]_[a-zA-Z0-9]{36,}\b/ },
    { name: 'Stripe live key', re: /\bsk_live_[a-zA-Z0-9]{24,}\b/ },
    { name: 'Stripe test key', re: /\bsk_test_[a-zA-Z0-9]{24,}\b/ },
    { name: 'Anthropic API key', re: /\bsk-ant-[a-zA-Z0-9-]{20,}\b/ },
    { name: 'OpenAI API key', re: /\bsk-[a-zA-Z0-9]{32,}\b/ },
    { name: 'Private key header', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
    { name: 'Bearer token', re: /\bBearer\s+[a-zA-Z0-9\-._~+/]{32,}\b/ },
    { name: 'Hardcoded JWT', re: /eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}/ },
];

const SECRET_NAMES = [
    'password',
    'passwd',
    'pwd',
    'secret',
    'api[_-]?key',
    'access[_-]?key',
    'auth[_-]?token',
    'private[_-]?key',
    'client[_-]?secret',
    'db[_-]?pass',
    'database[_-]?pass',
    'encryption[_-]?key',
    'signing[_-]?key',
    'jwt[_-]?secret',
    'webhook[_-]?secret',
];

// The word boundaries exclude names such as updatePassword and setSecretKey.
const SECRET_NAME = new RegExp(`\\b(?:${SECRET_NAMES.join('|')})\\b`, 'i');
const QUOTED_VALUE = /[=:]\s*['"`]([^'"`\s]{8,})['"`]/;
const PLACEHOLDER =
    /^(your[_-]|xxx|placeholder|example|changeme|todo|fixme|replace|insert|<|{|\$\{)/i;
const USES_ENV = /process\.env\./;
const COMMENT = /^(?:\/\/|#|\*)/;

/** Finds secret values that are hardcoded in source or config files. */
export async function checkSecrets(projectPath: string): Promise<CheckResult> {
    const paths = await listFiles(projectPath, CONFIG_AND_SOURCE_FILES, { ignore: TEST_FILES });
    const files = await readFiles(projectPath, paths);
    const issues = files.flatMap((file) =>
        file.content
            .split('\n')
            .flatMap((line, index) => checkLine(file.path, line.trim(), index + 1)),
    );

    return issues.length > 0 ? failed(...issues) : passed('No hardcoded secrets detected');
}

function checkLine(filePath: string, line: string, lineNumber: number): Issue[] {
    const name = findSecret(line);
    if (!name) return [];

    return [
        {
            id: `secret-${filePath}-${lineNumber}`,
            severity: 'critical',
            title: `Hardcoded secret: ${name}`,
            file: filePath,
            line: lineNumber,
            current:
                line.slice(0, MAX_LINE_PREVIEW) + (line.length > MAX_LINE_PREVIEW ? '...' : ''),
            required: 'Use process.env.YOUR_SECRET_NAME instead',
            fix: 'Move value to .env file, add .env to .gitignore, reference via process.env',
        },
    ];
}

function findSecret(line: string): string | null {
    if (COMMENT.test(line) || USES_ENV.test(line)) return null;

    const format = SECRET_FORMATS.find(({ re }) => re.test(line));
    if (format) return format.name;
    if (!SECRET_NAME.test(line)) return null;

    const value = QUOTED_VALUE.exec(line)?.[1];
    return value && !PLACEHOLDER.test(value) ? 'Hardcoded secret value' : null;
}
