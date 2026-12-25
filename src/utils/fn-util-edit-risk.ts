import type { Node } from '@babel/types';
import { lineOf, nameOf, parseSource, stringValue } from './fn-util-ast.js';
import { readInProject } from './fn-util-safe-file.js';
import type { FileChange, Snapshot } from './fn-util-snapshot.js';

/** The kind of risk that new code introduces. */
export type RiskKind = 'exec' | 'eval' | 'network' | 'fs-write' | 'env-dump' | 'obfuscation';

/** A risky construct that a run added to a file. */
export interface RiskFinding {
    file: string;
    /** Line in the file after the run, starting at 1. */
    line: number;
    kind: RiskKind;
    /** The source line, trimmed, for the user to recognise it. */
    snippet: string;
}

const LABELS: Record<RiskKind, string> = {
    exec: 'runs a program',
    eval: 'runs text as code',
    network: 'reaches the network',
    'fs-write': 'writes a file',
    'env-dump': 'reads all environment variables',
    obfuscation: 'hides code in encoded text',
};

/** A human label for a risk kind, such as "reaches the network". */
export function riskLabel(kind: RiskKind): string {
    return LABELS[kind];
}

const SOURCE_FILE = /(?<!\.d)\.[mc]?[jt]sx?$/;
const MAX_FINDINGS_PER_FILE = 25;
const MAX_SNIPPET = 160;

// Node core modules whose use in a fresh edit is worth a look.
const EXEC_MODULES = new Set(['child_process', 'node:child_process']);
const EVAL_MODULES = new Set(['vm', 'node:vm']);
const NETWORK_MODULES = new Set([
    'http',
    'https',
    'http2',
    'net',
    'tls',
    'dgram',
    'dns',
    'node:http',
    'node:https',
    'node:http2',
    'node:net',
    'node:tls',
    'node:dgram',
    'node:dns',
    'axios',
    'got',
    'undici',
    'node-fetch',
    'cross-fetch',
    'ws',
    'request',
    'superagent',
    'needle',
]);
// Method names (last segment of a call) that are worth a look in new code.
const EXEC_CALLS = new Set([
    'exec',
    'execSync',
    'execFile',
    'execFileSync',
    'spawn',
    'spawnSync',
    'fork',
]);
const FS_WRITE_CALLS = new Set([
    'writeFile',
    'writeFileSync',
    'appendFile',
    'appendFileSync',
    'createWriteStream',
    'outputFile',
    'outputFileSync',
    'writeJson',
    'writeJsonSync',
]);

const lastSegment = (name: string): string => name.slice(name.lastIndexOf('.') + 1);

/** Finds risky code that a run added to the project, by diffing against the snapshot. */
export async function findRiskyAdditions(
    before: Snapshot,
    changes: FileChange[],
): Promise<RiskFinding[]> {
    const findings: RiskFinding[] = [];
    for (const change of changes) {
        if (change.kind === 'deleted' || !SOURCE_FILE.test(change.file)) continue;
        const after = await readInProject(before.projectPath, change.file);
        if (after === null) continue;
        const beforeText = before.files.get(change.file)?.content?.toString('utf-8') ?? '';
        const added = addedLines(beforeText, after);
        if (added.size === 0) continue;
        findings.push(...risksInFile(change.file, after, added));
    }
    return findings;
}

/** Returns the 1-based line numbers that are present in `after` but not in `before`. */
export function addedLines(before: string, after: string): Set<number> {
    const counts = new Map<string, number>();
    for (const line of before.split(/\r?\n/)) counts.set(line, (counts.get(line) ?? 0) + 1);
    const added = new Set<number>();
    after.split(/\r?\n/).forEach((line, index) => {
        const left = counts.get(line) ?? 0;
        if (left > 0) counts.set(line, left - 1);
        else added.add(index + 1);
    });
    return added;
}

function risksInFile(file: string, content: string, added: Set<number>): RiskFinding[] {
    const lines = content.split(/\r?\n/);
    const snippet = (line: number) => (lines[line - 1] ?? '').trim().slice(0, MAX_SNIPPET);
    const source = parseSource(file, content);
    const raw: Array<{ line: number; kind: RiskKind }> =
        'error' in source ? scanText(lines, added) : scanAst(source.nodes, source.parents, added);

    const seen = new Set<string>();
    const findings: RiskFinding[] = [];
    for (const { line, kind } of raw) {
        const key = `${line}:${kind}`;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push({ file, line, kind, snippet: snippet(line) });
        if (findings.length >= MAX_FINDINGS_PER_FILE) break;
    }
    return findings;
}

function scanAst(
    nodes: Node[],
    parents: Map<Node, Node>,
    added: Set<number>,
): Array<{ line: number; kind: RiskKind }> {
    const out: Array<{ line: number; kind: RiskKind }> = [];
    const flag = (node: Node, kind: RiskKind) => {
        const line = lineOf(node);
        if (added.has(line)) out.push({ line, kind });
    };
    for (const node of nodes) {
        if (node.type === 'ImportDeclaration') {
            const kind = moduleKind(node.source.value);
            if (kind) flag(node, kind);
        } else if (node.type === 'CallExpression' || node.type === 'OptionalCallExpression') {
            const name = nameOf(node.callee);
            const seg = lastSegment(name);
            if (name === 'require' || node.callee.type === 'Import') {
                const kind = moduleKind(stringValue(node.arguments[0]) ?? '');
                if (kind) flag(node, kind);
            }
            if (EXEC_CALLS.has(seg)) flag(node, 'exec');
            else if (seg === 'eval') flag(node, 'eval');
            else if (seg === 'fetch') flag(node, 'network');
            else if (FS_WRITE_CALLS.has(seg)) flag(node, 'fs-write');
            else if (name === 'Buffer.from' && isEncoding(stringValue(node.arguments[1])))
                flag(node, 'obfuscation');
            else if (seg === 'atob') flag(node, 'obfuscation');
            else if (seg === 'fromCharCode' && node.arguments.length >= 8)
                flag(node, 'obfuscation');
        } else if (node.type === 'NewExpression') {
            const name = nameOf(node.callee);
            if (name === 'Function') flag(node, 'eval');
            else if (lastSegment(name) === 'WebSocket') flag(node, 'network');
        } else if (node.type === 'MemberExpression' && isWholeEnv(node, parents)) {
            flag(node, 'env-dump');
        } else if (node.type === 'StringLiteral' && isEncodedBlob(node.value)) {
            flag(node, 'obfuscation');
        }
    }
    return out;
}

function moduleKind(module: string): RiskKind | null {
    if (EXEC_MODULES.has(module)) return 'exec';
    if (EVAL_MODULES.has(module)) return 'eval';
    if (NETWORK_MODULES.has(module)) return 'network';
    return null;
}

function isEncoding(value: string | null): boolean {
    return value === 'base64' || value === 'hex';
}

// process.env used as a whole object, not a single process.env.NAME read.
function isWholeEnv(node: Node, parents: Map<Node, Node>): boolean {
    if (node.type !== 'MemberExpression') return false;
    if (nameOf(node.object) !== 'process') return false;
    const property = node.computed ? stringValue(node.property) : nameOf(node.property);
    if (property !== 'env') return false;
    const parent = parents.get(node);
    // process.env.NAME -> the parent reads one name; that is a normal read, not a dump.
    return !(parent?.type === 'MemberExpression' && parent.object === node);
}

function isEncodedBlob(value: string): boolean {
    if (value.length < 120) return false;
    return /^[A-Za-z0-9+/=\s]+$/.test(value) || /^[0-9a-f\s]+$/i.test(value);
}

// Used only when a file cannot be parsed, so the risky lines still get a heads-up.
const TEXT_PATTERNS: Array<{ re: RegExp; kind: RiskKind }> = [
    { re: /child_process|\b(exec|execSync|execFile|spawn|spawnSync)\s*\(/, kind: 'exec' },
    { re: /\beval\s*\(|new\s+Function\s*\(/, kind: 'eval' },
    {
        re: /\bfetch\s*\(|require\(\s*['"](?:https?|net|dgram|tls|dns)['"]|axios|node-fetch|\bWebSocket\b/,
        kind: 'network',
    },
    {
        re: /\b(writeFileSync|writeFile|appendFileSync|appendFile|createWriteStream)\s*\(/,
        kind: 'fs-write',
    },
    {
        re: /JSON\.stringify\s*\(\s*process\.env|Object\.(keys|entries|values)\s*\(\s*process\.env/,
        kind: 'env-dump',
    },
    { re: /Buffer\.from\s*\([^)]*['"](?:base64|hex)['"]|\batob\s*\(/, kind: 'obfuscation' },
];

function scanText(lines: string[], added: Set<number>): Array<{ line: number; kind: RiskKind }> {
    const out: Array<{ line: number; kind: RiskKind }> = [];
    for (const line of added) {
        const text = lines[line - 1] ?? '';
        for (const { re, kind } of TEXT_PATTERNS) if (re.test(text)) out.push({ line, kind });
    }
    return out;
}
