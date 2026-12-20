import type { Project, SourceFile } from '../types/fn-type-project.js';
import type { DynamicEnvRead, EnvRead } from '../types/fn-type-scan.js';
import { findConfigEnvReads } from './fn-detector-config-env.js';
import {
    helperAround,
    helperKey,
    helperOf,
    MAX_PARAMS,
    type EnvHelper,
    type EnvHelpers,
} from './fn-detector-env-helpers.js';
import {
    ancestorsOf,
    descendants,
    lineOf,
    localNames,
    nameOf,
    propertiesOf,
    stringValue,
    unwrap,
} from '../utils/fn-util-ast.js';
import type { Node } from '../utils/fn-util-ast.js';
import { createTextReader, type TextReader } from '../utils/fn-util-constants.js';

const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;
// Longer names exist only to make the scan slow.
const MAX_NAME_CHARS = 200;
const ENV_TEMPLATE =
    /^(\w+\/)?(\.env[\w.-]*\.(example|sample|template|dist)|(example|sample)\.env|env\.example)$/;
const ENV_OBJECT = /(^|\.)(env|envs|envVars)$/i;
const ENV_GETTER = /(^|\.)((config|configService)\.(get|getOrThrow)|\w*env\w*(\.\w+)?)$/i;
// Calls that pass all variables on, such as to a child process or a validation schema.
const PASSES_ALL =
    /(^|\.)(spawn|spawnSync|fork|exec|execSync|execFile|execFileSync|execa|execaNode|parse|safeParse|validate|validateSync|cleanEnv|createEnv|load|config|expand)$/;
const LISTS_ALL = /^Object\.(keys|values|entries)$/;
const ARRAY_METHODS = /\.(filter|forEach|map|every|some|find|reduce|flatMap)$/;
const SCHEMA_CALL = /(^|\.)(object|keys|cleanEnv|createEnv)$/i;
const MAX_RULE_DEPTH = 3;
const OPTIONAL_CALL = /\.(default|optional|nullish|nullable|catch)$/i;

/** Finds every place where production code reads an environment variable. */
export function findEnvReads(project: Project): EnvRead[] {
    const textOf = createTextReader(project.sources);
    const helpers = findHelpers(project);
    const reads = project.sources.flatMap((source) =>
        [
            ...findReadsInFile(source, textOf),
            ...findHelperReads(project, source, textOf, helpers),
        ].map((read) => (project.sideFiles.has(read.file) ? { ...read, optional: true } : read)),
    );
    reads.push(...findConfigEnvReads(project), ...findLibraryEnvReads(project));
    const named = reads.filter(({ name }) => name.length <= MAX_NAME_CHARS);
    const found = new Set(named.map(({ name }) => name));
    const unread = findTemplateNames(project).filter((name) => !found.has(name));
    return [...named, ...findMentions(project, unread)];
}

/** Finds the places that read variables by a name that the code builds at runtime. */
export function findDynamicEnvReads(project: Project): DynamicEnvRead[] {
    const textOf = createTextReader(project.sources);
    const unclear = findUnclearHelpers(project, textOf);
    return project.sources.flatMap((source) => {
        const aliases = envAliases(source);
        const isClearRead = (node: Node) => {
            const helper = helperAround(source, node, keyName(node));
            return helper !== null && !unclear.has(helperKey(helper));
        };
        return source.nodes
            .filter((node) => readsUnknownNames(source, node, aliases, textOf))
            .filter((node) => !isClearRead(node))
            .map((node) => ({ file: source.path, line: lineOf(node) }));
    });
}

function findHelpers(project: Project): EnvHelpers {
    const helpers: EnvHelpers = new Map();
    const add = (helper: EnvHelper | null) => {
        if (helper && !helpers.has(helperKey(helper))) helpers.set(helperKey(helper), helper);
    };
    for (const source of project.sources) {
        const aliases = envAliases(source);
        for (const node of source.nodes) {
            const isMember =
                node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression';
            if (!isMember || !isEnvObject(node.object, aliases)) continue;
            add(helperAround(source, node, keyName(node)));
        }
    }
    // A helper can call another one, such as positive(name) and integer(name).
    const direct = new Map(helpers);
    for (const source of project.sources) {
        for (const node of source.nodes) {
            const helper = helperOf(project, source, node, direct);
            if (helper) add(helperAround(source, node, argumentName(node, helper), helper));
        }
    }
    return helpers;
}

// A helper is clear when every call names its variable in the code.
function findUnclearHelpers(project: Project, textOf: TextReader): Set<string> {
    const helpers = findHelpers(project);
    const called = new Set<string>();
    const unclear = new Set<string>();
    const wrappers: Array<[helper: string, wrapper: string]> = [];
    for (const source of project.sources) {
        for (const node of source.nodes) {
            const helper = helperOf(project, source, node, helpers);
            if (!helper || node.type !== 'CallExpression') continue;
            called.add(helperKey(helper));
            const wrapper = helperAround(source, node, argumentName(node, helper), helper);
            if (wrapper) wrappers.push([helperKey(helper), helperKey(wrapper)]);
            else if (keyOf(source, node.arguments[helper.index], textOf) === null) {
                unclear.add(helperKey(helper));
            }
        }
    }
    for (const key of helpers.keys()) if (!called.has(key)) unclear.add(key);
    for (const [helper, wrapper] of wrappers) if (unclear.has(wrapper)) unclear.add(helper);
    return unclear;
}

function keyName(node: Node): string {
    const isMember = node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression';
    return isMember && node.computed ? nameOf(node.property) : '';
}

function argumentName(call: Node, { index }: EnvHelper): string {
    return call.type === 'CallExpression' ? nameOf(call.arguments[index]) : '';
}

function findHelperReads(
    project: Project,
    source: SourceFile,
    textOf: TextReader,
    helpers: EnvHelpers,
): EnvRead[] {
    return source.nodes.flatMap((node): EnvRead[] => {
        if (node.type !== 'CallExpression' || ENV_GETTER.test(nameOf(node.callee))) return [];
        const helper = helperOf(project, source, node, helpers);
        const name = helper && keyOf(source, node.arguments[helper.index], textOf);
        if (!helper || !name || !ENV_NAME.test(name)) return [];

        const fallback = node.arguments[helper.fallback];
        return [
            {
                name,
                file: source.path,
                line: lineOf(node),
                optional: helper.optional || Boolean(fallback) || isOptionalRead(source, node),
                declared: false,
                fallback: literalText(fallback),
            },
        ];
    });
}

function literalText(node: Node | undefined): string | undefined {
    if (node?.type === 'BooleanLiteral') return String(node.value);
    return stringValue(node) ?? undefined;
}

function readsUnknownNames(
    source: SourceFile,
    node: Node,
    aliases: Set<string>,
    textOf: TextReader,
): boolean {
    if (node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression') {
        const isComputed = node.computed && keyOf(source, node.property, textOf) === null;
        if (!isComputed || !isEnvObject(node.object, aliases) || isAssigned(source, node)) {
            return false;
        }
        return listedNames(source, node, aliases).length === 0 && !isInEnvHelper(source, node);
    }
    if (node.type === 'CallExpression' && LISTS_ALL.test(nameOf(node.callee))) {
        return isAllVariables(node.arguments[0], aliases) && !isPassedOn(source, node);
    }
    if (node.type === 'ForInStatement') return isAllVariables(node.right, aliases);
    if (node.type === 'SpreadElement' && isAllVariables(node.argument, aliases)) {
        return !isPassedOn(source, node);
    }
    return false;
}

/** Returns the names behind process.env[key] when key comes from a list of strings. */
function listedNames(source: SourceFile, node: Node, aliases: Set<string>): string[] {
    const isMember = node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression';
    if (!isMember || !node.computed || node.property.type !== 'Identifier') return [];
    if (!isEnvObject(node.object, aliases)) return [];

    const key = node.property.name;
    for (const parent of ancestorsOf(source, node)) {
        if (parent.type === 'ForOfStatement' && declares(parent.left, key)) {
            return stringsOf(source, parent.right);
        }
        const isCallback =
            (parent.type === 'ArrowFunctionExpression' || parent.type === 'FunctionExpression') &&
            parent.params[0]?.type === 'Identifier' &&
            parent.params[0].name === key;
        if (!isCallback) continue;

        const call = source.parents.get(parent);
        const isArrayCall =
            call?.type === 'CallExpression' &&
            call.callee.type === 'MemberExpression' &&
            ARRAY_METHODS.test(nameOf(call.callee));
        return isArrayCall && call.callee.type === 'MemberExpression'
            ? stringsOf(source, call.callee.object)
            : [];
    }
    return [];
}

function declares(node: Node, name: string): boolean {
    if (node.type === 'VariableDeclaration') {
        return node.declarations.some(({ id }) => id.type === 'Identifier' && id.name === name);
    }
    return node.type === 'Identifier' && node.name === name;
}

interface FileNames {
    /** The first value of each variable and function. */
    declared: Map<string, Node | null>;
    /** Variables that the code passes on as the variables of another program. */
    childEnvs: Set<string>;
    /** The names in each list of strings. */
    lists: Map<Node, string[]>;
}

const fileNames = new WeakMap<SourceFile, FileNames>();

// Remembered, because one file can have thousands of reads.
function namesIn(source: SourceFile): FileNames {
    const known = fileNames.get(source);
    if (known) return known;
    const names: FileNames = { declared: new Map(), childEnvs: new Set(), lists: new Map() };
    const declare = (name: string, value: Node | null) => {
        if (!names.declared.has(name)) names.declared.set(name, value);
    };
    for (const node of source.nodes) {
        if (node.type === 'FunctionDeclaration' && node.id) declare(node.id.name, node);
        if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
            declare(node.id.name, node.init ?? null);
        }
        // Covers const env = { ...process.env, PORT: 1 }, and later run(command, { env }).
        if (node.type === 'ObjectProperty' && nameOf(node.key) === 'env') {
            names.childEnvs.add(nameOf(node.value));
        }
    }
    fileNames.set(source, names);
    return names;
}

function declaredValue(source: SourceFile, name: string): Node | null {
    return namesIn(source).declared.get(name) ?? null;
}

function stringsOf(source: SourceFile, node: Node): string[] {
    const value = node.type === 'Identifier' ? declaredValue(source, node.name) : node;
    if (!value) return [];
    const { lists } = namesIn(source);
    const known = lists.get(value);
    if (known) return known;
    const names = listedStrings(unwrap(value));
    const list = names?.every((name) => ENV_NAME.test(name)) ? names : [];
    lists.set(value, list);
    return list;
}

// Returns null when a part is unknown.
function listedStrings(node: Node | null): string[] | null {
    if (node?.type === 'ConditionalExpression') {
        const both = [listedStrings(node.consequent), listedStrings(node.alternate)];
        return both.includes(null) ? null : (both.flat() as string[]);
    }
    if (node?.type !== 'ArrayExpression') return null;

    const parts = node.elements.map((element) => {
        if (element?.type === 'SpreadElement') return listedStrings(unwrap(element.argument));
        const name = stringValue(element);
        return name === null ? null : [name];
    });
    return parts.includes(null) ? null : (parts.flat() as string[]);
}

// A helper such as getEnv(name) reads process.env[name]. Its calls name the variable.
function isInEnvHelper(source: SourceFile, node: Node): boolean {
    for (const parent of ancestorsOf(source, node)) {
        const isFunction =
            parent.type === 'FunctionDeclaration' ||
            parent.type === 'ArrowFunctionExpression' ||
            parent.type === 'FunctionExpression';
        if (!isFunction) continue;
        if (takesObjectAndName(parent.params, node)) return true;

        const declarator = source.parents.get(parent);
        const name =
            parent.type === 'FunctionDeclaration'
                ? nameOf(parent.id)
                : declarator?.type === 'VariableDeclarator'
                  ? nameOf(declarator.id)
                  : '';
        return ENV_GETTER.test(name);
    }
    return false;
}

function takesObjectAndName(params: Node[], read: Node): boolean {
    if (read.type !== 'MemberExpression' && read.type !== 'OptionalMemberExpression') return false;
    if (params.length > MAX_PARAMS) return false;
    const names = params.map((param) =>
        nameOf(param.type === 'AssignmentPattern' ? param.left : param),
    );
    return [read.object, read.property].every((part) => names.includes(nameOf(part)));
}

// A copy of all variables for a child process does not read any of them.
function isPassedOn(source: SourceFile, node: Node): boolean {
    for (const parent of ancestorsOf(source, node)) {
        const isCall = parent.type === 'CallExpression' || parent.type === 'NewExpression';
        if (isCall && PASSES_ALL.test(nameOf(parent.callee))) return true;
        if (parent.type === 'ObjectProperty' && nameOf(parent.key) === 'env') return true;
        if (parent.type === 'VariableDeclarator') {
            return namesIn(source).childEnvs.has(nameOf(parent.id));
        }
    }
    return false;
}

// An object named env that the code builds itself, such as a validated copy, is not all of them.
function isAllVariables(node: Node | null | undefined, aliases: Set<string>): boolean {
    const name = nameOf(node);
    return name === 'process.env' || aliases.has(name);
}

/** Lists the variables of the .env templates with their example values. */
export function findTemplateValues(
    project: Project,
): Array<{ name: string; value: string; file: string }> {
    return [...project.configs]
        .filter(([file]) => ENV_TEMPLATE.test(file))
        .flatMap(([file, content]) =>
            [
                ...content.matchAll(
                    /^[ \t]*(?:export[ \t]+)?([A-Z][A-Z0-9_]*)[ \t]*=[ \t]*["']?([^"'\s#]*)/gm,
                ),
            ].map(([, name, value]) => ({ name, value, file })),
        );
}

/** Lists the variables in the .env template of the project. */
export function findTemplateNames(project: Project): string[] {
    const names = [...project.configs]
        .filter(([file]) => ENV_TEMPLATE.test(file))
        .flatMap(([, content]) => [
            ...content.matchAll(/^[ \t]*(?:export[ \t]+)?([A-Z][A-Z0-9_]*)[ \t]*=/gm),
        ])
        .map(([, name]) => name)
        .filter((name) => name.length <= MAX_NAME_CHARS);
    return [...new Set(names)];
}

// Covers custom config code that names the variable, such as { name: 'REDIS_URL' }.
function findMentions(project: Project, names: string[]): EnvRead[] {
    const missing = new Set(names);
    const mentions: EnvRead[] = [];
    for (const source of project.sources) {
        if (missing.size === 0) break;
        for (const node of source.nodes) {
            const name = stringValue(node);
            if (name === null || !missing.has(name)) continue;
            missing.delete(name);
            mentions.push({
                name,
                file: source.path,
                line: lineOf(node),
                optional: false,
                declared: false,
            });
        }
    }
    return names.flatMap((name) => mentions.filter((read) => read.name === name));
}

// Libraries that read a variable themselves when the code does not pass the option.
const LIBRARY_ENV = [
    { module: 'better-auth', call: 'betterAuth', option: 'secret', name: 'BETTER_AUTH_SECRET' },
    { module: '@auth/express', call: 'ExpressAuth', option: 'secret', name: 'AUTH_SECRET' },
];

function findLibraryEnvReads(project: Project): EnvRead[] {
    return project.sources.flatMap((source) =>
        LIBRARY_ENV.flatMap(({ module, call, option, name }) => {
            const locals = localNames(source, module, call);
            return source.nodes
                .filter((node) => node.type === 'CallExpression')
                .filter((node) => locals.includes(nameOf(node.callee)))
                .filter((node) => !propertiesOf(node.arguments[0]).has(option))
                .map((node) => ({
                    name,
                    file: source.path,
                    line: lineOf(node),
                    optional: false,
                    declared: false,
                }));
        }),
    );
}

// Names in a constant, such as Env.JWT_SECRET, count only as members, not plain identifiers.
function keyOf(source: SourceFile, node: Node, textOf: TextReader): string | null {
    const isMember = node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression';
    return stringValue(node) ?? (isMember ? textOf(source, node) : null);
}

function findReadsInFile(source: SourceFile, textOf: TextReader): EnvRead[] {
    const reads: EnvRead[] = [];
    const aliases = envAliases(source);
    const listed = new Set<string[]>();

    const add = (name: string, node: Node, details: Partial<EnvRead>) => {
        if (!ENV_NAME.test(name) && !isDirectRead(node)) return;
        const position = { name, file: source.path, line: lineOf(node) };
        reads.push({ ...position, optional: false, declared: false, ...details });
    };

    for (const node of source.nodes) {
        const names = listedNames(source, node, aliases);
        // Many loops over one list say the same as the first.
        if (!listed.has(names)) names.forEach((name) => add(name, node, {}));
        listed.add(names);

        const variable = envVariable(source, node, aliases, textOf);
        if (variable && !isAssigned(source, node)) {
            add(variable, node, {
                optional: isOptionalRead(source, node),
                fallback: fallbackOf(source, node),
            });
        }
        if (node.type === 'BinaryExpression' && node.operator === 'in') {
            if (isEnvObject(node.right, aliases)) add(stringValue(node.left) ?? '', node, {});
        }
        if (node.type === 'VariableDeclarator' && isEnvObject(node.init, aliases)) {
            for (const [name, fallback] of destructuredNames(node.id)) {
                add(name, node, {
                    optional: fallback !== null,
                    fallback: stringValue(fallback) ?? undefined,
                });
            }
        }
        if (node.type === 'CallExpression') {
            if (ENV_GETTER.test(nameOf(node.callee))) {
                const [name, fallback] = node.arguments;
                const hasFallback = Boolean(fallback) && fallback.type !== 'ObjectExpression';
                add((name && keyOf(source, name, textOf)) ?? '', node, {
                    optional: hasFallback || isOptionalRead(source, node),
                    fallback: stringValue(fallback) ?? undefined,
                });
            }
            const [object, key, value] = node.arguments;
            const helperName = isEnvObject(object, aliases) ? stringValue(key) : null;
            if (helperName) {
                const hasDefault = Boolean(value) && value.type !== 'ObjectExpression';
                add(helperName, node, {
                    optional: hasDefault,
                    fallback: stringValue(value) ?? undefined,
                });
            }
            for (const schema of envSchemas(node)) {
                for (const [name, rule] of propertiesOf(schema)) {
                    add(name, rule, { optional: isOptionalRule(source, rule), declared: true });
                }
            }
        }
    }

    return reads;
}

function envAliases(source: SourceFile): Set<string> {
    const aliases = new Set<string>();
    for (const { module, names } of source.imports) {
        if (module !== 'process' && module !== 'node:process') continue;
        for (const { local, imported } of names) {
            if (imported === 'env') aliases.add(local);
        }
    }
    for (const node of source.nodes) {
        if (node.type === 'AssignmentPattern' && nameOf(node.right) === 'process.env') {
            aliases.add(nameOf(node.left));
        }
        if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier') continue;
        if (nameOf(node.init) === 'process.env') aliases.add(node.id.name);
    }
    return aliases;
}

function isEnvObject(node: Node | null | undefined, aliases: Set<string>): boolean {
    const name = nameOf(node);
    return ENV_OBJECT.test(name) || aliases.has(name);
}

function envVariable(
    source: SourceFile,
    node: Node,
    aliases: Set<string>,
    textOf: TextReader,
): string | null {
    if (node.type !== 'MemberExpression' && node.type !== 'OptionalMemberExpression') return null;
    if (!isEnvObject(node.object, aliases)) return null;
    return node.computed ? keyOf(source, node.property, textOf) : nameOf(node.property);
}

// Only process.env itself can have variables in lowercase.
function isDirectRead(node: Node): boolean {
    return /^process\.env\.\w+$/.test(nameOf(node));
}

function isAssigned(source: SourceFile, node: Node): boolean {
    const parent = source.parents.get(node);
    const isCalled = parent?.type === 'CallExpression' && parent.callee === node;
    const isTarget = parent?.type === 'AssignmentExpression' && parent.left === node;
    return isCalled || (isTarget && parent.operator === '=');
}

function destructuredNames(pattern: Node): Array<[name: string, fallback: Node | null]> {
    if (pattern.type !== 'ObjectPattern') return [];
    return pattern.properties.flatMap((property): Array<[string, Node | null]> => {
        if (property.type !== 'ObjectProperty') return [];
        const { value } = property;
        return [[nameOf(property.key), value.type === 'AssignmentPattern' ? value.right : null]];
    });
}

function fallbackNode(source: SourceFile, node: Node): Node | null {
    let child = node;
    for (const parent of ancestorsOf(source, node)) {
        const isDefault =
            (parent.type === 'LogicalExpression' && parent.operator !== '&&') ||
            (parent.type === 'AssignmentExpression' && /^(\?\?|\|\|)=$/.test(parent.operator));
        if (isDefault) return parent.left === child ? parent.right : null;
        const isWrapper =
            parent.type === 'MemberExpression' ||
            parent.type === 'OptionalMemberExpression' ||
            parent.type === 'OptionalCallExpression' ||
            parent.type === 'CallExpression' ||
            parent.type === 'TSNonNullExpression' ||
            parent.type === 'TSAsExpression' ||
            parent.type === 'ParenthesizedExpression' ||
            parent.type === 'UnaryExpression';
        if (!isWrapper) return null;
        child = parent;
    }
    return null;
}

function fallbackOf(source: SourceFile, node: Node): string | undefined {
    return stringValue(fallbackNode(source, node)) ?? undefined;
}

function isOptionalRead(source: SourceFile, node: Node): boolean {
    if (fallbackNode(source, node) || isGuarded(source, node) || isCondition(source, node)) {
        return true;
    }

    const parent = source.parents.get(node);
    switch (parent?.type) {
        case 'BinaryExpression':
            return true;
        case 'LogicalExpression':
            return parent.operator === '&&' && parent.left === node;
        default:
            return false;
    }
}

// Covers if (process.env.X) and if (a && process.env.X), but not if (!process.env.X) throw.
function isCondition(source: SourceFile, node: Node): boolean {
    let child = node;
    for (const parent of ancestorsOf(source, node)) {
        if (parent.type === 'LogicalExpression') {
            child = parent;
            continue;
        }
        const isTest = parent.type === 'IfStatement' || parent.type === 'ConditionalExpression';
        return isTest && parent.test === child;
    }
    return false;
}

function isGuarded(source: SourceFile, node: Node): boolean {
    const name = nameOf(node);
    if (!name) return false;
    let child = node;
    for (const parent of ancestorsOf(source, node)) {
        const isBranch = parent.type === 'ConditionalExpression' || parent.type === 'IfStatement';
        if (isBranch && parent.test !== child) {
            if (namesInTest(parent.test).has(name)) return true;
        }
        child = parent;
    }
    return false;
}

const testNames = new WeakMap<Node, Set<string>>();

// Remembered, because one test can guard thousands of reads.
function namesInTest(test: Node): Set<string> {
    const known = testNames.get(test);
    if (known) return known;
    const names = new Set([...descendants(test)].map(nameOf));
    testNames.set(test, names);
    return names;
}

// A validation schema describes variables when all of its keys look like variables.
function envSchemas(call: Node): Node[] {
    if (
        call.type !== 'CallExpression' ||
        !SCHEMA_CALL.test(nameOf(call.callee) || calleeEnd(call))
    ) {
        return [];
    }
    const nested = propertiesOf(call.arguments[0]);
    const candidates = [...call.arguments, nested.get('server'), nested.get('client')];
    return candidates.filter((node): node is Node => {
        const names = [...propertiesOf(node).keys()];
        return names.length > 0 && names.every((name) => ENV_NAME.test(name));
    });
}

function calleeEnd(call: Node): string {
    if (call.type !== 'CallExpression' || call.callee.type !== 'MemberExpression') return '';
    return `.${nameOf(call.callee.property)}`;
}

interface RuleSigns {
    optional: boolean;
    required: boolean;
    isJoi: boolean;
}

const signsByDepth = new WeakMap<Node, Map<number, RuleSigns>>();

// Remembered, because thousands of rules can share one helper.
function signsOf(source: SourceFile, rule: Node, depth = 0): RuleSigns {
    const known = signsByDepth.get(rule) ?? new Map<number, RuleSigns>();
    signsByDepth.set(rule, known);
    const signs = known.get(depth) ?? readSigns(source, rule, depth);
    known.set(depth, signs);
    return signs;
}

function readSigns(source: SourceFile, rule: Node, depth: number): RuleSigns {
    const signs: RuleSigns = { optional: false, required: false, isJoi: false };
    for (const node of descendants(rule)) {
        if (/^joi\./i.test(nameOf(node))) signs.isJoi = true;
        if (node.type !== 'CallExpression') continue;
        const method = calleeEnd(node);
        if (OPTIONAL_CALL.test(method)) signs.optional = true;
        if (method === '.required') signs.required = true;
        const options = propertiesOf(node.arguments[0]);
        if (options.has('default') || options.has('devDefault')) signs.optional = true;
    }
    const value = depth > MAX_RULE_DEPTH ? null : ruleValue(source, rule);
    if (!value) return signs;
    const inner = signsOf(source, value, depth + 1);
    return {
        optional: signs.optional || inner.optional,
        required: signs.required || inner.required,
        isJoi: signs.isJoi || inner.isJoi,
    };
}

// The variable or function that a rule starts with, such as port in port.default(3000).
function ruleValue(source: SourceFile, rule: Node): Node | null {
    let start = unwrap(rule);
    while (start.type === 'CallExpression' && start.callee.type === 'MemberExpression') {
        start = start.callee.object;
    }
    const isCall = start.type === 'CallExpression';
    const name = nameOf(start.type === 'CallExpression' ? start.callee : start);
    const value = name && declaredValue(source, name);
    if (!value) return null;
    const isFunction = 'params' in value && 'body' in value;
    // Without every argument, a default inside the helper can be undefined.
    const given = start.type === 'CallExpression' ? start.arguments.length : 0;
    const isUsable = isCall === isFunction && (!isFunction || value.params.length <= given);
    return isUsable ? value : null;
}

function isOptionalRule(source: SourceFile, rule: Node): boolean {
    const { optional, required, isJoi } = signsOf(source, rule);
    // Joi keys are optional unless they are marked as required.
    return optional || (isJoi && !required);
}
