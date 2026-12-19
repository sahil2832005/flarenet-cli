import path from 'node:path';
import type { Project, SourceFile } from '../types/fn-type-project.js';
import type { EnvRead } from '../types/fn-type-scan.js';
import { importsModule, lineOf, nameOf, propertiesOf, stringValue } from '../utils/fn-util-ast.js';
import type { Node } from '../utils/fn-util-ast.js';
import { hasDependency } from '../utils/fn-util-project.js';

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const CONFIG_DIR = /^(config|src\/config)\//;
const CUSTOM_VARIABLES = /^(src\/)?config\/custom-environment-variables\.(json|ya?ml)$/;
const DEFAULT_CONFIG = /^(src\/)?config\/default\.(json|ya?ml)$/;
const SETTINGS_FILE = /\.(ya?ml|json)$/;
// ${NAME} or ${NAME:-default}, as in Spring-style and Compose-style settings files.
const PLACEHOLDER = /\$\{([A-Za-z_][A-Za-z0-9_]{0,199})(:?-[^}]{0,500})?\}/g;
const MAX_SETTING_DEPTH = 20;

/** Finds variables that settings libraries and settings files name. */
export function findConfigEnvReads(project: Project): EnvRead[] {
    return [
        ...findNodeConfigReads(project),
        ...project.sources
            .filter((source) => importsModule(source, 'convict'))
            .flatMap(findConvictReads),
        ...findPlaceholderReads(project),
    ];
}

// The "config" package maps settings to variables in custom-environment-variables.json.
function findNodeConfigReads(project: Project): EnvRead[] {
    const usesPackage =
        hasDependency(project, 'config') &&
        project.sources.some((source) => importsModule(source, 'config'));
    if (!usesPackage) return [];

    const file = [...project.configs.keys()].find((name) => CUSTOM_VARIABLES.test(name));
    if (!file) return [];
    const defaultsFile = [...project.configs.keys()].find((name) => DEFAULT_CONFIG.test(name));
    const mapping = parseSettings(file, project.configs.get(file) ?? '');
    const defaults = defaultsFile
        ? parseSettings(defaultsFile, project.configs.get(defaultsFile) ?? '')
        : {};

    return flatten(mapping).flatMap(([settingPath, value]): EnvRead[] => {
        const name = typeof value === 'string' ? value : (value as { __name?: unknown })?.__name;
        if (typeof name !== 'string' || !ENV_NAME.test(name)) return [];
        const hasDefault = valueAt(defaults, settingPath) !== undefined;
        return [readOf(name, file, lineIn(project, file, name), hasDefault)];
    });
}

// Covers convict({ db: { host: { env: 'DB_HOST', default: 'localhost' } } }).
function findConvictReads(source: SourceFile): EnvRead[] {
    return source.nodes.flatMap((node): EnvRead[] => {
        const properties = propertiesOf(node);
        const name = stringValue(properties.get('env'));
        if (node.type !== 'ObjectExpression' || !name || !ENV_NAME.test(name)) return [];
        const isSetting =
            properties.has('default') || properties.has('format') || properties.has('doc');
        if (!isSetting) return [];
        return [
            readOf(name, source.path, lineOf(node), hasDefaultValue(properties.get('default'))),
        ];
    });
}

function hasDefaultValue(node: Node | undefined): boolean {
    if (!node) return false;
    if (node.type === 'NullLiteral' || nameOf(node) === 'undefined') return false;
    return stringValue(node) !== '';
}

// Settings files with ${NAME}, but only files that the app loads by name.
function findPlaceholderReads(project: Project): EnvRead[] {
    const loaded = [...project.configs.keys()].filter(
        (file) => SETTINGS_FILE.test(file) && isLoadedByApp(project, file),
    );
    return loaded.flatMap((file) => {
        const content = project.configs.get(file) ?? '';
        return [...content.matchAll(PLACEHOLDER)].map(([match, name, fallback]) =>
            readOf(name, file, lineIn(project, file, match), Boolean(fallback)),
        );
    });
}

// A file counts when production code names it, as in readFileSync('config/app.yaml').
function isLoadedByApp(project: Project, file: string): boolean {
    if (CUSTOM_VARIABLES.test(file)) return false;
    const base = path.posix.basename(file);
    const names = CONFIG_DIR.test(file) ? [base, file] : [file, `./${file}`, base];
    return project.sources.some((source) =>
        source.nodes.some((node) => {
            const text = stringValue(node);
            return (
                text !== null && names.some((name) => text === name || text.endsWith(`/${name}`))
            );
        }),
    );
}

function readOf(name: string, file: string, line: number, optional: boolean): EnvRead {
    return { name, file, line, optional, declared: true };
}

// JSON, or a simple YAML file of nested "key: value" lines.
function parseSettings(file: string, content: string): Record<string, unknown> {
    if (file.endsWith('.json')) {
        try {
            return JSON.parse(content) as Record<string, unknown>;
        } catch {
            return {};
        }
    }
    return parseSimpleYaml(content);
}

function parseSimpleYaml(content: string): Record<string, unknown> {
    const root: Record<string, unknown> = {};
    const stack: Array<{ indent: number; value: Record<string, unknown> }> = [
        { indent: -1, value: root },
    ];

    for (const line of content.split('\n')) {
        const match = /^(\s*)([\w-]+):(.*)$/.exec(line.split(/\s#/, 1)[0].trimEnd());
        if (!match) continue;
        const [, spaces, key, rest] = match;
        const raw = rest.trim();
        while (stack.length > 1 && stack[stack.length - 1].indent >= spaces.length) stack.pop();

        const parent = stack[stack.length - 1].value;
        if (raw === '') {
            const child: Record<string, unknown> = {};
            parent[key] = child;
            stack.push({ indent: spaces.length, value: child });
        } else {
            parent[key] = raw.replace(/^["']|["']$/g, '');
        }
    }
    return root;
}

function flatten(value: unknown, prefix: string[] = []): Array<[string[], unknown]> {
    const isObject = typeof value === 'object' && value !== null && !Array.isArray(value);
    if (!isObject || '__name' in value || prefix.length >= MAX_SETTING_DEPTH) {
        return prefix.length > 0 ? [[prefix, value]] : [];
    }
    return Object.entries(value).flatMap(([key, child]) => flatten(child, [...prefix, key]));
}

function valueAt(root: unknown, keys: string[]): unknown {
    let value = root;
    for (const key of keys) {
        if (typeof value !== 'object' || value === null) return undefined;
        value = (value as Record<string, unknown>)[key];
    }
    return value === '' || value === null ? undefined : value;
}

function lineIn(project: Project, file: string, text: string): number {
    const index = (project.configs.get(file) ?? '')
        .split('\n')
        .findIndex((line) => line.includes(text));
    return index + 1 || 1;
}
