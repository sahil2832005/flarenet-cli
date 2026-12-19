import type { Project, SourceFile } from '../types/fn-type-project.js';
import type { ServerListen } from '../types/fn-type-scan.js';
import type { Node } from '../utils/fn-util-ast.js';
import { descendants, lineOf, nameOf, propertiesOf, stringValue } from '../utils/fn-util-ast.js';

const HOST_VALUE = /^(localhost|::1?|\d+(\.\d+){3})$/;
const LISTEN_CALL = /\.listen$/;
const MAIN_FILE = /^(src\/)?(main|server|index|app)\.\w+$/;
// Port arguments are numbers, variables or calls such as Number(...). Events are strings.
const NOT_A_PORT = /Function|ArrayExpression|BooleanLiteral|ObjectExpression/;

/** Finds the calls that start a web server, the most likely one first. */
export function findServers(project: Project): ServerListen[] {
    const servers = project.sources.flatMap((source) =>
        source.nodes.flatMap((node) => toServer(project, source, node) ?? []),
    );
    return servers.sort((a, b) => Number(MAIN_FILE.test(b.file)) - Number(MAIN_FILE.test(a.file)));
}

function toServer(project: Project, source: SourceFile, node: Node): ServerListen | null {
    if (node.type !== 'CallExpression') return null;
    const isServe = source.imports.some(({ module }) => module === '@hono/node-server');
    const callee = nameOf(node.callee);
    if (!LISTEN_CALL.test(callee) && !(isServe && callee === 'serve')) return null;

    const { port, host } = listenArguments(source, node.arguments);
    if (!port || NOT_A_PORT.test(port.type)) return null;

    const text = stringValue(port);
    if (text !== null && !/^\d+$/.test(text)) return null;
    const isFixed = port.type === 'NumericLiteral' || text !== null;
    const hostName = nameOf(host).split('.').pop() ?? '';
    return {
        file: source.path,
        line: lineOf(node),
        port: source.content.slice(port.start ?? 0, port.end ?? 0),
        isFixedPort: isFixed,
        host: host ? (hostOf(source, host) ?? configuredHost(project, hostName)) : null,
        hasHost: Boolean(host),
        hostName,
    };
}

// Covers listen(port, host), listen({ port, host }) and variables with either.
function listenArguments(source: SourceFile, args: Node[]): { port?: Node; host?: Node } {
    const first = resolveVariable(source, args[0]);
    if (first?.type === 'ObjectExpression') {
        const options = propertiesOf(first);
        return {
            port: resolveVariable(source, options.get('port')),
            host: resolveVariable(source, options.get('host')),
        };
    }

    const second = resolveVariable(source, args[1]);
    const isHost = second && !second.type.includes('Function');
    return { port: first, host: isHost ? second : undefined };
}

function resolveVariable(source: SourceFile, node: Node | undefined): Node | undefined {
    if (node?.type !== 'Identifier') return node;
    for (const child of source.nodes) {
        if (child.type !== 'VariableDeclarator' || child.id.type !== 'Identifier') continue;
        if (child.id.name === node.name && child.init) return child.init;
    }
    return node;
}

// The default also counts, because HOST is often not set.
function hostOf(source: SourceFile, host: Node): string | null {
    const value = host.type === 'LogicalExpression' ? host.right : host;
    return stringValue(resolveVariable(source, value));
}

function configuredHost(project: Project, hostName: string): string | null {
    return /^host$/i.test(hostName) ? defaultHost(project) : null;
}

// Covers a config file with process.env.HOST || '127.0.0.1', and an environment schema with
// HOST: z.string().default('127.0.0.1').
function defaultHost(project: Project): string | null {
    for (const { nodes } of project.sources) {
        for (const node of nodes) {
            if (node.type === 'LogicalExpression' && nameOf(node.left) === 'process.env.HOST') {
                return stringValue(node.right);
            }
            if (node.type !== 'ObjectProperty' || nameOf(node.key) !== 'HOST') continue;
            const values = [...descendants(node.value)].map(stringValue);
            const host = values.find((value) => value !== null && HOST_VALUE.test(value));
            if (host) return host;
        }
    }
    return null;
}
