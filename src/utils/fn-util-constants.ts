import type { SourceFile } from '../types/fn-type-project.js';
import { nameOf, propertiesOf, stringValue, unwrap } from './fn-util-ast.js';
import type { Node } from './fn-util-ast.js';

const MAX_DEPTH = 8;
// A path has a few parts. More steps mean code that is made to keep the scan busy.
const MAX_STEPS = 1_000;

/** Returns the text of an expression, or null when the code does not show it. */
export type TextReader = (source: SourceFile, node: Node | null | undefined) => string | null;

/** Creates a reader that follows constants, such as ROUTES.HEALTH, in every file. */
export function createTextReader(sources: SourceFile[]): TextReader {
    const constants = new Map<string, Map<SourceFile, Node[]>>();
    const add = (name: string, source: SourceFile, node: Node, depth = 0) => {
        const value = unwrap(node);
        const files = constants.get(name) ?? new Map<SourceFile, Node[]>();
        constants.set(name, files);
        const values = files.get(source);
        if (values) values.push(value);
        else files.set(source, [value]);
        if (depth > MAX_DEPTH) return;
        for (const [key, child] of propertiesOf(value)) {
            add(`${name}.${key}`, source, child, depth + 1);
        }
    };

    for (const source of sources) {
        for (const node of source.nodes) {
            if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) {
                add(node.id.name, source, node.init);
            }
            if (node.type !== 'TSEnumDeclaration') continue;
            for (const { id, initializer } of node.body?.members ?? node.members ?? []) {
                if (!initializer) continue;
                add(`${node.id.name}.${stringValue(id) ?? nameOf(id)}`, source, initializer);
            }
        }
    }

    const read = (
        source: SourceFile,
        node: Node | null | undefined,
        limit = { steps: MAX_STEPS },
        depth = 0,
    ): string | null => {
        const value = node && unwrap(node);
        if (!value || depth > MAX_DEPTH || limit.steps-- <= 0) return null;

        const parts = partsOf(value);
        if (parts) {
            let joined = '';
            for (const part of parts) {
                const text = typeof part === 'string' ? part : read(source, part, limit, depth + 1);
                if (text === null) return null;
                joined += text;
            }
            return joined;
        }

        const files = constants.get(nameOf(value)) ?? new Map<SourceFile, Node[]>();
        const own = files.get(source);
        let answer: string | null = null;
        for (const [file, items] of own ? [[source, own] as const] : files) {
            for (const item of items) {
                const text = item === value ? null : read(file, item, limit, depth + 1);
                // Two different values for one name do not give a certain answer.
                if (text === null || (answer !== null && text !== answer)) return null;
                answer = text;
            }
        }
        return answer;
    };
    return (source, node) => read(source, node);
}

// Splits 'text', `${a}/b` and a + '/b' into their parts.
function partsOf(node: Node): Array<string | Node> | null {
    const text = stringValue(node);
    if (text !== null) return [text];
    if (node.type === 'TemplateLiteral') {
        return node.quasis.flatMap((quasi, index) => {
            const expression = node.expressions[index];
            return [quasi.value.cooked ?? '', ...(expression ? [expression] : [])];
        });
    }
    return node.type === 'BinaryExpression' && node.operator === '+'
        ? [node.left, node.right]
        : null;
}
