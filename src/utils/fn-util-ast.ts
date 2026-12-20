import { parse, type ParserPlugin } from '@babel/parser';
import type { ImportDeclaration, Node } from '@babel/types';
import type { ImportedName, ModuleImport, SourceFile } from '../types/fn-type-project.js';

type ImportSpecifiers = ImportDeclaration['specifiers'][number];

/** Parses a source file. Returns the parser error when the code is not valid. */
export function parseSource(path: string, content: string): SourceFile | ParseError {
    const isTypeScript = /\.[mc]?ts$/.test(path);
    const plugins: ParserPlugin[] = ['decorators-legacy', isTypeScript ? 'typescript' : 'jsx'];

    try {
        const ast = parse(content, {
            sourceType: 'unambiguous',
            allowReturnOutsideFunction: true,
            allowAwaitOutsideFunction: true,
            errorRecovery: true,
            plugins,
        });
        const parents = new Map<Node, Node>();
        const nodes = [...descendants(ast, parents)];
        return { path, content, nodes, parents, imports: findImports(nodes, parents) };
    } catch (error) {
        const loc = (error as { loc?: { line?: number } }).loc;
        const message = error instanceof Error ? error.message : String(error);
        return { error: message.replace(/\s*\(\d+:\d+\)$/, ''), line: loc?.line };
    }
}

/** The reason why a file could not be parsed. */
export interface ParseError {
    error: string;
    line?: number;
}

/** Lists a node and every node below it, parents first. */
export function* descendants(root: Node, parents?: Map<Node, Node>): Generator<Node> {
    // A list instead of recursion, because code can be nested thousands of levels deep.
    const waiting = [root];
    for (let node = waiting.pop(); node; node = waiting.pop()) {
        yield node;
        const children = childrenOf(node);
        for (const child of children) parents?.set(child, node);
        for (const child of children.reverse()) waiting.push(child);
    }
}

function childrenOf(node: Node): Node[] {
    return Object.keys(node).flatMap((key) => {
        if (key === 'loc' || key.endsWith('Comments') || key === 'tokens') return [];
        const value = node[key as keyof Node] as unknown;
        return (Array.isArray(value) ? value : [value]).filter(isNode);
    });
}

/** Lists the parents of a node, nearest first. */
export function* ancestorsOf(source: Pick<SourceFile, 'parents'>, node: Node): Generator<Node> {
    let parent = source.parents.get(node);
    while (parent) {
        yield parent;
        parent = source.parents.get(parent);
    }
}

// Longer names exist only to make the scan slow.
const MAX_NAME_CHARS = 1_000;

/** Returns the dotted name of an expression, such as "process.env.PORT". */
export function nameOf(node: Node | null | undefined): string {
    switch (node?.type) {
        case 'Identifier':
            return node.name.length > MAX_NAME_CHARS ? '' : node.name;
        case 'ThisExpression':
            return 'this';
        case 'MemberExpression':
        case 'OptionalMemberExpression': {
            const property = node.computed ? stringValue(node.property) : nameOf(node.property);
            return property ? `${nameOf(node.object)}.${property}` : '';
        }
        case 'TSNonNullExpression':
        case 'TSAsExpression':
            return nameOf(node.expression);
        default:
            return '';
    }
}

const valuesByName = new WeakMap<Node[], Map<string, Node[]>>();

/** Returns the values that a file gives to a variable at its declaration. */
export function valuesOf({ nodes }: Pick<SourceFile, 'nodes'>, name: string): Node[] {
    let values = valuesByName.get(nodes);
    if (!values) {
        values = new Map();
        for (const node of nodes) {
            if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier') continue;
            if (!node.init) continue;
            const known = values.get(node.id.name);
            if (known) known.push(node.init);
            else values.set(node.id.name, [node.init]);
        }
        valuesByName.set(nodes, values);
    }
    return values.get(name) ?? [];
}

/** Removes TypeScript casts and Object.freeze() from around a value. */
export function unwrap(node: Node): Node {
    switch (node.type) {
        case 'TSAsExpression':
        case 'TSSatisfiesExpression':
        case 'TSNonNullExpression':
        case 'TSTypeAssertion':
        case 'ParenthesizedExpression':
            return unwrap(node.expression);
        case 'CallExpression':
            return nameOf(node.callee) === 'Object.freeze' && node.arguments[0]
                ? unwrap(node.arguments[0])
                : node;
        default:
            return node;
    }
}

/** Returns the value of a plain string, or null for anything else. */
export function stringValue(value: Node | null | undefined): string | null {
    const node = value && unwrap(value);
    if (node?.type === 'StringLiteral') return node.value;
    if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) {
        return node.quasis[0].value.cooked ?? null;
    }
    return null;
}

/** Returns the properties of an object literal, by name. */
export function propertiesOf(value: Node | null | undefined): Map<string, Node> {
    const properties = new Map<string, Node>();
    const node = value && unwrap(value);
    if (node?.type !== 'ObjectExpression') return properties;

    for (const property of node.properties) {
        if (property.type === 'SpreadElement') continue;
        const name = property.computed ? null : (stringValue(property.key) ?? nameOf(property.key));
        if (!name) continue;
        properties.set(name, property.type === 'ObjectProperty' ? property.value : property);
    }
    return properties;
}

/** Returns the line of a node, starting at 1. */
export function lineOf(node: Node): number {
    return node.loc?.start.line ?? 1;
}

/** Returns the local names that a file gives to the exports of a module. */
export function localNames(source: SourceFile, module: string, imported?: string): string[] {
    return source.imports
        .filter((item) => item.module === module)
        .flatMap((item) => item.names)
        .filter((name) => !imported || name.imported === imported)
        .map((name) => name.local);
}

/** Returns true when a file imports a module or one of its subpaths. */
export function importsModule(source: SourceFile, module: string): boolean {
    return source.imports.some(
        (item) => item.module === module || item.module.startsWith(`${module}/`),
    );
}

function findImports(nodes: Node[], parents: Map<Node, Node>): ModuleImport[] {
    return nodes.flatMap((node): ModuleImport[] => {
        if (node.type === 'ImportDeclaration') {
            // Type imports are gone when the app runs.
            const specifiers = node.specifiers.filter(
                (item) => item.type !== 'ImportSpecifier' || item.importKind !== 'type',
            );
            const isTypeOnly = node.specifiers.length > 0 && specifiers.length === 0;
            if (node.importKind === 'type' || isTypeOnly) return [];
            return [{ module: node.source.value, names: specifiers.map(importedName) }];
        }
        const exported = reexportedModule(node);
        if (exported) return [{ module: exported, names: [] }];

        const module = requiredModule(node);
        return module ? [{ module, names: assignedNames(node, parents) }] : [];
    });
}

function importedName(item: ImportSpecifiers): ImportedName {
    const local = item.local.name;
    if (item.type === 'ImportDefaultSpecifier') return { local, imported: 'default' };
    if (item.type === 'ImportNamespaceSpecifier') return { local, imported: '*' };
    return { local, imported: stringValue(item.imported) ?? nameOf(item.imported) };
}

function reexportedModule(node: Node): string | null {
    switch (node.type) {
        case 'ExportNamedDeclaration':
        case 'ExportAllDeclaration':
            return node.exportKind === 'type' ? null : stringValue(node.source);
        case 'TSExternalModuleReference':
            return stringValue(node.expression);
        default:
            return null;
    }
}

function requiredModule(node: Node): string | null {
    if (node.type !== 'CallExpression') return null;
    const isImport = node.callee.type === 'Import' || nameOf(node.callee) === 'require';
    return isImport ? stringValue(node.arguments[0]) : null;
}

function assignedNames(call: Node, parents: Map<Node, Node>): ImportedName[] {
    let imported = '*';
    let value: Node = call;

    for (const parent of ancestorsOf({ parents }, call)) {
        if (parent.type === 'MemberExpression' && parent.object === value) {
            imported = nameOf(parent.property);
        } else if (parent.type === 'VariableDeclarator') {
            if (parent.id.type === 'Identifier') return [{ local: parent.id.name, imported }];
            if (parent.id.type !== 'ObjectPattern') return [];
            return parent.id.properties.flatMap((property) =>
                property.type === 'ObjectProperty' && property.value.type === 'Identifier'
                    ? [{ local: property.value.name, imported: nameOf(property.key) }]
                    : [],
            );
        } else if (parent.type !== 'AwaitExpression') {
            return [];
        }
        value = parent;
    }
    return [];
}

function isNode(value: unknown): value is Node {
    return typeof value === 'object' && value !== null && 'type' in value && 'start' in value;
}

export type { Node };
