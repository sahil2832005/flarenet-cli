import type { Project, SourceFile } from '../types/fn-type-project.js';
import type { CheckResult, Issue, ProjectFacts } from '../types/fn-type-scan.js';
import type { Node } from '../utils/fn-util-ast.js';
import { descendants, importsModule, lineOf, nameOf } from '../utils/fn-util-ast.js';
import { checkResult } from '../utils/fn-util-check-result.js';
import { hasDependency } from '../utils/fn-util-project.js';

const ENV_FILE = /(^|\/)\.env(\.[\w-]+)*$/;
const SETTINGS_FILE = /^(src\/)?config\/(default|production)\.(json|ya?ml|[cm]?js|ts)$/;
const CUSTOM_VARIABLES = /^(src\/)?config\/custom-environment-variables\.(json|ya?ml)$/;
const TEMPLATE_FILE = /\.(example|sample|template|dist|test|testing|ci)$/;
const ASSIGNMENT = /^[ \t]*(\w+)[ \t]*=[ \t]*\S{6,}/gm;
const SECRET_NAME = /SECRET|PASSWORD|TOKEN|PRIVATE_KEY|API_KEY|ACCESS_KEY/;

/** Rules 5 and 6: settings come from the environment, not from a committed .env file. */
export function checkDotenv({ project }: ProjectFacts): CheckResult {
    const issues = [
        ...findCommittedSecrets(project.configs),
        ...project.sources.filter((source) => importsModule(source, 'dotenv')).flatMap(findThrows),
        ...findRequiredEnvFile(project.pkg.scripts?.start),
        ...findMissingConfigFiles(project),
    ];
    return checkResult(issues, 'App starts without a .env file');
}

function findCommittedSecrets(configs: Map<string, string>): Issue[] {
    return [...configs]
        .filter(([file]) => ENV_FILE.test(file) && !TEMPLATE_FILE.test(file))
        .filter(([, content]) =>
            [...content.matchAll(ASSIGNMENT)].some(([, name]) => SECRET_NAME.test(name)),
        )
        .map(([file]) => ({
            id: `committed-env-${file}`,
            rule: 5,
            severity: 'critical',
            title: 'Secrets in a .env file that git does not ignore',
            file,
            current: 'The file is part of the repository',
            required: 'Only a template without values, such as .env.example',
            fix: `Add "${file}" to .gitignore and remove it from git. Replace the secrets in it.`,
        }));
}

// Covers: const result = dotenv.config(); if (result.error) throw result.error;
function findThrows(source: SourceFile): Issue[] {
    const results: string[] = [];
    const issues: Issue[] = [];

    for (const node of source.nodes) {
        if (node.type === 'VariableDeclarator' && node.init?.type === 'CallExpression') {
            if (/(^|\.)config$/.test(nameOf(node.init.callee))) results.push(nameOf(node.id));
        }
        if (node.type !== 'IfStatement' || !stopsApp(node.consequent)) continue;
        if (
            !results.some((name) =>
                contains(node.test, (child) => nameOf(child) === `${name}.error`),
            )
        ) {
            continue;
        }
        issues.push({
            id: `required-env-file-${source.path}`,
            rule: 6,
            severity: 'critical',
            title: 'App stops when there is no .env file',
            file: source.path,
            line: lineOf(node),
            current: 'The code throws when dotenv finds no file',
            required: 'The app starts with variables from the environment only',
            fix: 'Remove the check for the dotenv error.',
        });
    }
    return issues;
}

function stopsApp(body: Node): boolean {
    return contains(
        body,
        (node) =>
            node.type === 'ThrowStatement' ||
            (node.type === 'CallExpression' && nameOf(node.callee) === 'process.exit'),
    );
}

function contains(root: Node, matches: (node: Node) => boolean): boolean {
    for (const node of descendants(root)) {
        if (matches(node)) return true;
    }
    return false;
}

// The config package needs a settings file. A template that people copy by hand is not one.
function findMissingConfigFiles(project: Project): Issue[] {
    // Without the package, an import of config/... is a folder of the app itself.
    const user = hasDependency(project, 'config')
        ? project.sources.find((source) => importsModule(source, 'config'))
        : undefined;
    if (!user) return [];

    const hasSettings = project.files.some((file) => SETTINGS_FILE.test(file));
    const hasVariables = project.files.some((file) => CUSTOM_VARIABLES.test(file));
    if (hasSettings || hasVariables) return [];

    const templates = project.files.filter((file) => /^(src\/)?config\/.+\.template$/.test(file));
    return [
        {
            id: 'missing-config-file',
            rule: 6,
            severity: 'critical',
            title: 'App needs a settings file that is not in the repository',
            file: templates[0] ?? user.path,
            current:
                templates.length > 0 ? `Only ${templates.join(', ')}` : 'No config/default.json',
            required: 'Settings from environment variables',
            fix:
                'Add config/custom-environment-variables.json that maps each setting to a ' +
                'variable, and config/default.json with the values that are not secret.',
        },
    ];
}

// Node stops when the file of --env-file is missing.
function findRequiredEnvFile(start = ''): Issue[] {
    if (!/--env-file[= ]/.test(start)) return [];
    return [
        {
            id: 'required-env-file-start',
            rule: 6,
            severity: 'critical',
            title: 'Start script needs a .env file',
            file: 'package.json',
            current: `"start": "${start}"`,
            required: 'A start script without --env-file',
            fix: 'Remove --env-file from the start script. Use it only in the dev script.',
        },
    ];
}
