import type { SourceFile } from '../types/fn-type-project.js';
import { nameOf, propertiesOf, stringValue, unwrap } from './fn-util-ast.js';
import type { Node } from './fn-util-ast.js';

const MAX_DEPTH = 8;

/** Returns the text of an expression, or null when the code does not show it. */
export type TextReader = (source: SourceFile, node: Node | null | undefined) => string | null;

interface Constant {
    source: SourceFile;
    value: Node;
}

/** Creates a reader that follows constants, such as ROUTES.HEALTH, in every file. */
export function createTextReader(sources: SourceFile[]): TextReader {
    const constants = new Map<string, Constant[]>();
    const add = (name: string, source: SourceFile, node: Node, depth = 0) => {
        const value = unwrap(node);
        constants.set(name, [...(constants.get(name) ?? []), { source, value }]);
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

    const read = (source: SourceFile, node: Node | null | undefined, depth = 0): string | null => {
        const value = node && unwrap(node);
        if (!value || depth > MAX_DEPTH) return null;

        const parts = partsOf(value);
        if (parts) {
            const texts = parts.map((part) =>
                typeof part === 'string' ? part : read(source, part, depth + 1),
            );
            return texts.includes(null) ? null : texts.join('');
        }

        const found = constants.get(nameOf(value)) ?? [];
        const sameFile = found.filter((item) => item.source === source);
        const texts = (sameFile.length > 0 ? sameFile : found).map((item) =>
            item.value === value ? null : read(item.source, item.value, depth + 1),
        );
        // Two different values for one name do not give a certain answer.
        return new Set(texts).size === 1 ? texts[0] : null;
    };
    return read;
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
