import path from 'node:path';
import type { AppProcess, Project, SourceFile } from '../types/fn-type-project.js';
import {
    importsModule,
    localNames,
    nameOf,
    propertiesOf,
    stringValue,
} from '../utils/fn-util-ast.js';
import type { Node } from '../utils/fn-util-ast.js';
import { AUTOLOADERS } from '../utils/fn-util-project.js';

// Read by database tools, so the app does not have to import them.
const DATABASE_CONFIG =
    /(^|\/)((drizzle|prisma)\.config|knexfile|ormconfig|data-?source|typeorm\.config)\.[mc]?[jt]s$/i;
const MAIN_FILES = [
    'src/main',
    'src/server',
    'src/index',
    'src/app',
    'main',
    'server',
    'index',
    'app',
];
const STARTS_SERVER = /\.listen\(|\bserve\(/;

interface Reachable {
    sources: SourceFile[];
    /** Files that only side processes load. Empty when the imports cannot be followed. */
    sideFiles: Set<string>;
}

/**
 * Keeps the files that the app loads, so that unused scripts do not count as needs.
 * Keeps every file when the imports cannot be followed for certain.
 */
export function selectReachable(project: Project): Reachable {
    const everything = { sources: project.sources, sideFiles: new Set<string>() };
    const coreEntries = findEntries(project, ({ role }) => role !== 'other');
    const sideEntries = findEntries(project, ({ role }) => role === 'other');

    const core = followImports(project, coreEntries);
    const side = followImports(project, sideEntries);
    if (!core || !side) return everything;

    // Without the web server, the entry file was not the right one.
    const servers = project.sources.filter((source) => STARTS_SERVER.test(source.content));
    if (servers.length > 0 && !servers.some(({ path }) => core.has(path))) return everything;

    const keep = (source: SourceFile) =>
        core.has(source.path) || side.has(source.path) || DATABASE_CONFIG.test(source.path);
    const sideFiles = new Set([...side].filter((file) => !core.has(file)));
    return { sources: project.sources.filter(keep), sideFiles };
}

// Returns null when the imports cannot be followed for certain.
function followImports(project: Project, entries: string[]): Set<string> | null {
    const byPath = new Map(project.sources.map((source) => [source.path, source]));
    const reachable = new Set(entries);
    for (const file of reachable) {
        const source = byPath.get(file);
        if (!source) continue;
        if (loadsDynamically(source)) return null;

        const started = startedFiles(project, source);
        if (started === null) return null;
        for (const target of started) reachable.add(target);

        for (const { module } of source.imports) {
            const { file: target, isLocal } = project.resolve(file, module);
            if (target) reachable.add(target);
            else if (isLocal && mightExist(project, module)) return null;
        }
    }
    return reachable;
}

// The files that the processes run, or the usual main file for the core processes.
function findEntries(project: Project, matches: (process: AppProcess) => boolean): string[] {
    const isCore = matches({ role: 'web' } as AppProcess);
    const named = project.processes
        .filter(matches)
        .flatMap(({ files }) => files)
        .flatMap((file) => findSource(project, file) ?? []);
    if (named.length > 0 || !isCore) return [...new Set(named)];

    const candidates = [project.pkg.main ?? '', ...MAIN_FILES];
    const entry = candidates.map((file) => findSource(project, file)).find(Boolean);
    return entry ? [entry] : [];
}

// Maps build output to its source, such as dist/server.js to src/server.ts.
function findSource(project: Project, file: string): string | null {
    if (!file || !/^[\w./-]+$/.test(file)) return null;
    const normalized = path.posix.normalize(file);
    const [, output] = /^(?:dist|build|out|lib)\/(.+)$/.exec(normalized) ?? [];
    const candidates = output ? [output, `src/${output}`, normalized] : [normalized];

    for (const candidate of candidates) {
        const { file: source } = project.resolve('package.json', `./${candidate}`);
        if (source && project.sources.some((item) => item.path === source)) return source;
    }
    return null;
}

// Calls that start a file in a new thread or process.
const STARTERS: Array<{ module: string; imported: string }> = [
    { module: 'worker_threads', imported: 'Worker' },
    { module: 'node:worker_threads', imported: 'Worker' },
    { module: 'child_process', imported: 'fork' },
    { module: 'node:child_process', imported: 'fork' },
    { module: 'piscina', imported: 'default' },
    { module: 'piscina', imported: 'Piscina' },
];

/**
 * Finds the files that a file starts as a thread or a child process, as in
 * new Worker('./job.js'). Returns null when a path cannot be worked out.
 */
function startedFiles(project: Project, source: SourceFile): string[] | null {
    const starters = new Set(
        STARTERS.flatMap(({ module, imported }) => [
            ...localNames(source, module, imported),
            ...localNames(source, module, '*').map((name) => `${name}.${imported}`),
        ]),
    );
    if (starters.size === 0) return [];

    const files: string[] = [];
    for (const node of source.nodes) {
        const isCall = node.type === 'CallExpression' || node.type === 'NewExpression';
        if (!isCall || !starters.has(nameOf(node.callee))) continue;

        const [first] = node.arguments;
        const options = propertiesOf(first);
        const relative = filePathOf(options.get('filename') ?? first);
        const target = relative && project.resolve(source.path, relative).file;
        if (!target) return null;
        files.push(target);
    }
    return files;
}

// Covers './job.js', path.join(__dirname, 'job.js') and new URL('./job.js', import.meta.url).
function filePathOf(node: Node | undefined): string | null {
    const text = stringValue(node);
    if (text !== null) return text.startsWith('.') ? text : `./${text}`;
    if (node?.type === 'NewExpression' && nameOf(node.callee) === 'URL') {
        return filePathOf(node.arguments[0]);
    }
    const isJoin =
        node?.type === 'CallExpression' && /^path\.(join|resolve)$/.test(nameOf(node.callee));
    if (!isJoin || nameOf(node.arguments[0]) !== '__dirname') return null;

    const parts = node.arguments.slice(1).map((part) => stringValue(part));
    return parts.every((part) => part !== null) ? `./${parts.join('/')}` : null;
}

// Covers require(name), import(name) and libraries that load a folder.
function loadsDynamically(source: SourceFile): boolean {
    if (AUTOLOADERS.some((name) => importsModule(source, name))) return true;
    return source.nodes.some((node) => {
        if (node.type !== 'CallExpression') return false;
        const isImport = node.callee.type === 'Import' || nameOf(node.callee) === 'require';
        return isImport && stringValue(node.arguments[0]) === null;
    });
}

// Generated files do not exist. Any other missing file means that an alias is unknown.
function mightExist(project: Project, module: string): boolean {
    const name = path.posix.basename(module).replace(/\.[mc]?[jt]s$/, '');
    return project.sources.some(({ path: file }) => path.posix.parse(file).name === name);
}
