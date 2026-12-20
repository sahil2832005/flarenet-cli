import type { Project, SourceFile } from '../types/fn-type-project.js';
import { ancestorsOf, descendants, nameOf } from '../utils/fn-util-ast.js';
import type { Node } from '../utils/fn-util-ast.js';

const FALLBACK_NAME = /default|fallback/i;
/** More parameters exist only to make the scan slow. */
export const MAX_PARAMS = 20;

/** A function that reads the variable named by one of its parameters, such as required(name). */
export interface EnvHelper {
    name: string;
    file: string;
    /** Position of the parameter with the variable name. */
    index: number;
    /** Position of the parameter with the default value, or -1. */
    fallback: number;
    /** True when the function works without the variable and without a default in the call. */
    optional: boolean;
}

/**
 * Returns the function around a node when the given name is one of its parameters. The inner
 * helper is the one that the function calls, if it does not read process.env itself.
 */
export function helperAround(
    source: SourceFile,
    node: Node,
    key: string,
    inner?: EnvHelper,
): EnvHelper | null {
    if (!key) return null;
    for (const parent of ancestorsOf(source, node)) {
        if (!('params' in parent) || !Array.isArray(parent.params)) continue;
        const params = parent.params as Node[];
        if (params.length > MAX_PARAMS) continue;
        const names = params.map(paramName);
        const index = names.indexOf(key);
        if (index === -1) continue;

        const name = functionName(source, parent);
        if (!name) return null;
        const throws = inner ? !inner.optional : canThrow(parent);
        const fallback = names.findIndex(
            (item, position) => position > index && (!throws || FALLBACK_NAME.test(item)),
        );
        const hasDefault = params[fallback]?.type === 'AssignmentPattern';
        const optional = hasDefault || (fallback === -1 && !throws);
        return { name, file: source.path, index, fallback, optional };
    }
    return null;
}

/** The helpers of a project, by file and name. */
export type EnvHelpers = Map<string, EnvHelper>;

/** Returns the key of a helper in the list of helpers. */
export function helperKey({ file, name }: Pick<EnvHelper, 'file' | 'name'>): string {
    return `${file}\n${name}`;
}

/** Returns the helper that a call runs, from the same file or from an import. */
export function helperOf(
    project: Project,
    source: SourceFile,
    call: Node,
    helpers: EnvHelpers,
): EnvHelper | undefined {
    if (call.type !== 'CallExpression' || helpers.size === 0) return undefined;
    const called = nameOf(call.callee).replace(/^this\./, '');
    if (!called) return undefined;
    const own = helpers.get(helperKey({ file: source.path, name: called }));
    if (own) return own;

    const key = importedKeys(project, source).get(called);
    return key === undefined ? undefined : helpers.get(key);
}

const imported = new WeakMap<SourceFile, Map<string, string>>();

// Remembered, because one file can have thousands of calls.
function importedKeys(project: Project, source: SourceFile): Map<string, string> {
    const known = imported.get(source);
    if (known) return known;
    const keys = new Map<string, string>();
    for (const { module, names } of source.imports) {
        const { file } = project.resolve(source.path, module);
        if (!file) continue;
        for (const name of names) {
            if (!keys.has(name.local))
                keys.set(name.local, helperKey({ file, name: name.imported }));
        }
    }
    imported.set(source, keys);
    return keys;
}

const throwing = new WeakMap<Node, boolean>();

// Remembered, because one function can hold many reads.
function canThrow(node: Node): boolean {
    const known = throwing.get(node);
    if (known !== undefined) return known;
    let found = false;
    for (const { type } of descendants(node)) {
        if (type !== 'ThrowStatement') continue;
        found = true;
        break;
    }
    throwing.set(node, found);
    return found;
}

function paramName(param: Node): string {
    return nameOf(param.type === 'AssignmentPattern' ? param.left : param);
}

function functionName(source: SourceFile, node: Node): string {
    if (node.type === 'FunctionDeclaration') return nameOf(node.id);
    if (node.type === 'ClassMethod' || node.type === 'ObjectMethod') return nameOf(node.key);
    const parent = source.parents.get(node);
    return parent?.type === 'VariableDeclarator' ? nameOf(parent.id) : '';
}
