import { isGeneratedSecret } from '../detectors/fn-detector-env.js';
import type { SourceFile } from '../types/fn-type-project.js';
import type { CheckResult, EnvRead, Issue, ProjectFacts } from '../types/fn-type-scan.js';
import type { Node } from '../utils/fn-util-ast.js';
import { lineOf, nameOf, stringValue } from '../utils/fn-util-ast.js';
import { checkResult } from '../utils/fn-util-check-result.js';

// Formats that only real credentials have.
const SECRET_FORMATS = [
    { name: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/ },
    { name: 'GitHub token', re: /\b(gh[pousr]_[a-zA-Z0-9]{36,}|github_pat_\w{60,})\b/ },
    { name: 'Stripe key', re: /\b[sr]k_(live|test)_[a-zA-Z0-9]{24,}\b/ },
    { name: 'Anthropic API key', re: /\bsk-ant-[a-zA-Z0-9-]{20,}\b/ },
    { name: 'OpenAI API key', re: /\bsk-(proj-)?[a-zA-Z0-9]{32,}\b/ },
    { name: 'private key', re: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];
const LOCKFILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml)$/;
const TEMPLATE_FILE = /\.(example|sample|template|dist)$/;

const SECRET_NAME =
    /(secret|password|passwd|private_?key|encryption_?key|api_?key|access_?key|auth_?token)$/i;
// Validation rules such as "min:8".
const VALIDATION_RULE = /^[a-z]+:\d/;
const PLACEHOLDER = /^(your|xxx|placeholder|example|change|todo|replace|insert|test|<|\{|\$)/i;
const URL_WITH_PASSWORD = /^[\w+]+:\/\/[^/\s:@]+:([^/\s@]+)@([^/\s:?]+)/;
// A host without a dot is a local or Docker Compose name.
const LOCAL_HOST = /^([\w-]+|127\.0\.0\.1|0\.0\.0\.0)$/;

/** Rule 5: the code contains no secrets. */
export function checkSecrets({ project, envReads }: ProjectFacts): CheckResult {
    const issues = [
        ...project.sources.flatMap(findSecretsInCode),
        ...findSecretsInConfigs(project.configs),
        ...envReads.filter(isSecretFallback).map(fallbackIssue),
    ];
    return checkResult(issues, 'No secrets in code');
}

function findSecretsInCode(source: SourceFile): Issue[] {
    const issues: Issue[] = [];
    for (const node of source.nodes) {
        const format = findFormat(stringValue(node) ?? '');
        if (format) issues.push(secretIssue(format, source.path, lineOf(node)));

        const { name, value } = assignedString(node);
        if (SECRET_NAME.test(name) && looksRandom(value)) {
            issues.push(secretIssue(`value of "${name}"`, source.path, lineOf(node)));
        }
    }
    return issues;
}

function findSecretsInConfigs(configs: Map<string, string>): Issue[] {
    return [...configs].flatMap(([file, content]) => {
        if (LOCKFILE.test(file) || TEMPLATE_FILE.test(file)) return [];
        return content.split('\n').flatMap((line, index) => {
            const format = SECRET_FORMATS.find(({ re }) => re.test(line));
            return format ? [secretIssue(format.name, file, index + 1)] : [];
        });
    });
}

function findFormat(value: string): string | null {
    const [, password, host] = URL_WITH_PASSWORD.exec(value) ?? [];
    if (password && !LOCAL_HOST.test(host) && !PLACEHOLDER.test(password)) {
        return 'password in a URL';
    }
    return SECRET_FORMATS.find(({ re }) => re.test(value))?.name ?? null;
}

// Covers const x = '...', x = '...' and { x: '...' }.
function assignedString(node: Node): { name: string; value: string } {
    switch (node.type) {
        case 'VariableDeclarator':
            return { name: nameOf(node.id), value: stringValue(node.init) ?? '' };
        case 'AssignmentExpression':
            return { name: nameOf(node.left), value: stringValue(node.right) ?? '' };
        case 'ObjectProperty':
            return {
                name: stringValue(node.key) ?? nameOf(node.key),
                value: stringValue(node.value) ?? '',
            };
        default:
            return { name: '', value: '' };
    }
}

// Words, paths and header names are not secrets. A digit is the best sign of a real one.
function looksRandom(value: string): boolean {
    return (
        value.length >= 6 &&
        /\d/.test(value) &&
        !/[\s/]/.test(value) &&
        !VALIDATION_RULE.test(value) &&
        !PLACEHOLDER.test(value)
    );
}

function isSecretFallback(read: EnvRead): boolean {
    const isSecret = SECRET_NAME.test(read.name) || isGeneratedSecret(read.name);
    return isSecret && Boolean(read.fallback);
}

function fallbackIssue(read: EnvRead): Issue {
    return {
        id: `secret-fallback-${read.file}-${read.line}`,
        rule: 5,
        severity: 'critical',
        title: `${read.name} has a default value in the code`,
        file: read.file,
        line: read.line,
        current: `process.env.${read.name} with a fixed default`,
        required: `process.env.${read.name} without a default`,
        fix: `Remove the default. Throw an error at startup when ${read.name} is missing.`,
    };
}

function secretIssue(name: string, file: string, line: number): Issue {
    return {
        id: `secret-${file}-${line}`,
        rule: 5,
        severity: 'critical',
        title: `Secret in the code: ${name}`,
        file,
        line,
        current: 'A fixed value',
        required: 'A value from process.env',
        fix: 'Read the value from an environment variable. Replace the exposed secret with a new one.',
    };
}
