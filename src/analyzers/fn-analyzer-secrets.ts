import { isGeneratedSecret } from '../detectors/fn-detector-env.js';
import type { SourceFile } from '../types/fn-type-project.js';
import type { CheckResult, EnvRead, Issue, ProjectFacts } from '../types/fn-type-scan.js';
import type { Node } from '../utils/fn-util-ast.js';
import { lineOf, nameOf, stringValue } from '../utils/fn-util-ast.js';
import { checkResult } from '../utils/fn-util-check-result.js';
import { isSecretFile, isSettingsWithSecret } from '../utils/fn-util-secret-files.js';
import {
    findSecretFormat,
    hasUrlPassword,
    isSecretName,
    looksRandom,
} from '../utils/fn-util-secrets.js';

const LOCKFILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml)$/;
const TEMPLATE_FILE = /\.(example|sample|template|dist)$/;
const ENV_FILE = /(^|\/)\.env[^/]*$/;
// Claude Code cannot read such a file, so the user moves the value.
const HIDDEN_ISSUE = {
    required: 'A value from process.env, and no secret in the repository',
    fix:
        'Delete the value from the file by hand, and read it from an environment variable. ' +
        'Replace the exposed secret with a new one. The CLI does not send this file to Claude Code.',
};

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
        if (isSecretName(name) && looksRandom(value)) {
            issues.push(secretIssue(`value of "${name}"`, source.path, lineOf(node)));
        }
    }
    return issues;
}

function findSecretsInConfigs(configs: Map<string, string>): Issue[] {
    return [...configs].flatMap(([file, content]) => {
        if (LOCKFILE.test(file) || TEMPLATE_FILE.test(file)) return [];
        const isHidden =
            !ENV_FILE.test(file) && (isSecretFile(file) || isSettingsWithSecret(file, content));
        return content.split('\n').flatMap((line, index) => {
            const format = findSecretFormat(line);
            if (!format) return [];
            const issue = secretIssue(format, file, index + 1);
            if (!isHidden) return [issue];
            const title = `Secret in a settings file: ${format}`;
            return [{ ...issue, ...HIDDEN_ISSUE, id: `secret-file-${file}-${index + 1}`, title }];
        });
    });
}

function findFormat(value: string): string | null {
    return hasUrlPassword(value) ? 'password in a URL' : findSecretFormat(value);
}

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

function isSecretFallback(read: EnvRead): boolean {
    const isSecret = isSecretName(read.name) || isGeneratedSecret(read.name);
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
