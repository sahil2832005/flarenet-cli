import fs from 'fs-extra';
import { glob } from 'glob';
import path from 'node:path';
import type {
    AppProcess,
    PackageJson,
    Project,
    SourceFile,
    UnreadableFile,
} from '../types/fn-type-project.js';
import { parseSource } from '../utils/fn-util-ast.js';
import { runGit } from '../utils/fn-util-git.js';
import { isObject, isText } from '../utils/fn-util-json.js';
import { findProcesses } from './fn-scanner-processes.js';
import { selectReachable } from './fn-scanner-reachable.js';
import { createResolver } from './fn-scanner-resolver.js';

const MAX_FILE_BYTES = 512 * 1024;

const IGNORED_DIRS = /(^|\/)(node_modules|\.git|\.next|\.nx|vendor)\/|^(dist|build|out|coverage)\//;
const SOURCE_FILE = /(?<!\.d)\.[mc]?[jt]s$/;
const SOURCE_FILE_OR_SCRIPT = /((?<!\.d)\.[mc]?[jt]s|(^|\/)[^./]+)$/;
const CONFIG_FILE =
    /(^|\/)(\.env[^/]*|\.nvmrc|\.node-version|Dockerfile[^/]*|Procfile|ecosystem\.config\.[cm]?js|[^/]+\.(json|ya?ml|prisma|sql))$/;

const NON_PRODUCTION_DIRS =
    /(^|\/)(tests?|testing|test-[\w-]+|factories|__tests__|__mocks__|mocks?|mocked\w*|specs?|e2e|cypress|fixtures?|examples?|docs?|scripts|benchmarks?|seeds?|seeders|public|static|assets|\.[^/]+)\//;
const NON_PRODUCTION_FILES = /(\.(test|spec|e2e-spec|stories|bench)\.|(^|\/)seed[^/]*$)/;

// Settings of build and test tools. Drizzle and Prisma describe the database.
const TOOL_CONFIG = /^(?!drizzle|prisma)[^/]+\.config\.([\w-]+\.)?[mc]?[jt]s$/;

// Fields of package.json that hold a text, and fields that hold texts by name.
const TEXT_FIELDS = ['name', 'main', 'type', 'packageManager'];
const TEXT_MAP_FIELDS = [
    'scripts',
    'engines',
    'volta',
    'prisma',
    '_moduleAliases',
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
];

/** Reads a project from disk. All checks work on the result. */
export async function loadProject(projectPath: string): Promise<Project> {
    const stats = await fs.stat(projectPath).catch(() => null);
    if (!stats) throw new Error(`Folder not found: ${projectPath}`);
    if (!stats.isDirectory()) throw new Error(`Not a folder: ${projectPath}`);

    const pkgPath = path.join(projectPath, 'package.json');
    if (!(await fs.pathExists(pkgPath))) {
        throw new Error('No package.json found. Is this a Node.js project?');
    }

    const pkg = await readPackage(pkgPath);
    const files = await listFiles(projectPath);
    const configs = new Map<string, string>();
    for (const file of files.filter((name) => CONFIG_FILE.test(name))) {
        const content = await readText(path.join(projectPath, file));
        if (content !== null) configs.set(file, content);
    }

    const processes = findProcesses(pkg, configs);
    const processDirs = findProcessDirs(processes, files);
    const sources: SourceFile[] = [];
    const unreadable: UnreadableFile[] = [];
    for (const file of files) {
        const isSource =
            isProductionSource(file, files) ||
            isEntryScript(file, processes) ||
            isInProcessDir(file, processDirs);
        if (!isSource) continue;

        const content = await readText(path.join(projectPath, file));
        if (content === null) continue;
        const source = parseSource(file, content);
        if ('error' in source) unreadable.push({ file, line: source.line, reason: source.error });
        else sources.push(source);
    }

    const resolve = createResolver(files, configs, pkg);
    const project: Project = {
        path: projectPath,
        pkg,
        files,
        configs,
        sources,
        processes,
        sideFiles: new Set(),
        unreadable: [],
        resolve,
    };
    const reached = { ...project, ...selectReachable(project) };
    return { ...reached, unreadable: unreadable.filter(({ file }) => isUsed(reached, file)) };
}

// A broken file matters only when the app starts it or imports it.
function isUsed(project: Project, file: string): boolean {
    // "node ." and a missing start script run package.json main, or index.js.
    const entries = [
        project.pkg.main ?? 'index.js',
        ...project.processes.flatMap(({ files }) => files),
    ];
    const started = entries.some((item) => item.replace(/^\.\//, '') === file);
    return (
        started ||
        project.sources.some((source) =>
            source.imports.some(({ module }) => project.resolve(source.path, module).file === file),
        )
    );
}

async function readPackage(pkgPath: string): Promise<PackageJson> {
    let content: unknown;
    try {
        content = await fs.readJson(pkgPath);
    } catch {
        throw new Error('package.json is not valid JSON.');
    }
    if (!isObject(content)) throw new Error('package.json does not contain a JSON object.');
    return Object.fromEntries(Object.entries(content).flatMap(readField));
}

// Leaves out values of the wrong type, such as a number as a script.
function readField([name, value]: [string, unknown]): Array<[string, unknown]> {
    if (TEXT_FIELDS.includes(name)) return isText(value) ? [[name, value]] : [];
    if (name === 'imports') return isObject(value) ? [[name, value]] : [];
    if (!TEXT_MAP_FIELDS.includes(name)) return [[name, value]];
    if (!isObject(value)) return [];
    const texts = Object.entries(value).filter(([, item]) => isText(item));
    return [[name, Object.fromEntries(texts)]];
}

async function listFiles(projectPath: string): Promise<string[]> {
    const files = (await listGitFiles(projectPath)) ?? (await listAllFiles(projectPath));
    return files.filter((file) => !IGNORED_DIRS.test(file)).sort();
}

// Git leaves out ignored files, such as a local .env. Returns null outside a repository.
async function listGitFiles(projectPath: string): Promise<string[] | null> {
    const files = await gitFiles(projectPath, ['--cached', '--others', '--exclude-standard']);
    if (!files?.includes('package.json')) return null;
    // A file that is deleted but not committed is still in the index.
    const deleted = new Set(await gitFiles(projectPath, ['--deleted']));
    return files.filter((file) => !deleted.has(file));
}

async function gitFiles(projectPath: string, options: string[]): Promise<string[] | null> {
    const output = await runGit(projectPath, ['ls-files', '-z', ...options]);
    return output === null ? null : output.split('\0').filter(Boolean);
}

async function listAllFiles(projectPath: string): Promise<string[]> {
    return glob('**/*', {
        cwd: projectPath,
        dot: true,
        nodir: true,
        posix: true,
        ignore: ['**/node_modules/**', '.git/**'],
    });
}

function isProductionSource(file: string, files: string[]): boolean {
    return (
        SOURCE_FILE.test(file) &&
        !NON_PRODUCTION_DIRS.test(file) &&
        !NON_PRODUCTION_FILES.test(file) &&
        !TOOL_CONFIG.test(file) &&
        !isInNestedPackage(file, files)
    );
}

// The Express generator starts the server from bin/www, which has no extension.
function isEntryScript(file: string, processes: AppProcess[]): boolean {
    const isEntry = processes.some(({ files }) => files.includes(file));
    return isEntry && SOURCE_FILE_OR_SCRIPT.test(file);
}

// A process can start a file in a folder that is usually skipped, such as scripts/.
function findProcessDirs(processes: AppProcess[], files: string[]): string[] {
    const entries = processes.flatMap((process) => process.files);
    const dirs = entries
        .filter((file) => NON_PRODUCTION_DIRS.test(file))
        .map((file) => file.split('/')[0])
        .filter((dir) => files.some((name) => name.startsWith(`${dir}/`)));
    return [...new Set(dirs)];
}

function isInProcessDir(file: string, dirs: string[]): boolean {
    return (
        SOURCE_FILE.test(file) &&
        !NON_PRODUCTION_FILES.test(file) &&
        dirs.some((dir) => file.startsWith(`${dir}/`))
    );
}

function isInNestedPackage(file: string, files: string[]): boolean {
    const dirs = file.split('/').slice(0, -1);
    return dirs.some((_dir, index) =>
        files.includes(`${dirs.slice(0, index + 1).join('/')}/package.json`),
    );
}

async function readText(filePath: string): Promise<string | null> {
    try {
        const { size } = await fs.stat(filePath);
        return size <= MAX_FILE_BYTES ? await fs.readFile(filePath, 'utf-8') : null;
    } catch {
        return null;
    }
}
