import { execa } from 'execa';
import fs from 'fs-extra';
import { glob } from 'glob';
import path from 'node:path';
import type { AppProcess, PackageJson, Project, SourceFile } from '../types/fn-type-project.js';
import { parseSource } from '../utils/fn-util-ast.js';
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

/** Reads a project from disk. All checks work on the result. */
export async function loadProject(projectPath: string): Promise<Project> {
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
    for (const file of files) {
        const isSource =
            isProductionSource(file, files) ||
            isEntryScript(file, processes) ||
            isInProcessDir(file, processDirs);
        if (!isSource) continue;

        const content = await readText(path.join(projectPath, file));
        const source = content === null ? null : parseSource(file, content);
        if (source) sources.push(source);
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
        resolve,
    };
    return { ...project, ...selectReachable(project) };
}

async function readPackage(pkgPath: string): Promise<PackageJson> {
    try {
        return (await fs.readJson(pkgPath)) as PackageJson;
    } catch {
        throw new Error('package.json is not valid JSON.');
    }
}

async function listFiles(projectPath: string): Promise<string[]> {
    const files = (await listGitFiles(projectPath)) ?? (await listAllFiles(projectPath));
    return files.filter((file) => !IGNORED_DIRS.test(file)).sort();
}

// Git leaves out ignored files, such as a local .env. Returns null outside a repository.
async function listGitFiles(projectPath: string): Promise<string[] | null> {
    const args = ['ls-files', '-z', '--cached', '--others', '--exclude-standard'];
    const { exitCode, stdout } = await execa('git', ['-c', 'core.fsmonitor=false', ...args], {
        cwd: projectPath,
        reject: false,
    });
    const files = exitCode === 0 ? stdout.split('\0').filter(Boolean) : [];
    return files.includes('package.json') ? files : null;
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
