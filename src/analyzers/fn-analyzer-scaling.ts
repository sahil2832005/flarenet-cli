import type { SourceFile } from '../types/fn-type-project.js';
import type { CheckResult, Issue, ProjectFacts } from '../types/fn-type-scan.js';
import type { Node } from '../utils/fn-util-ast.js';
import {
    descendants,
    importsModule,
    lineOf,
    localNames,
    nameOf,
    propertiesOf,
} from '../utils/fn-util-ast.js';
import { checkResult } from '../utils/fn-util-check-result.js';
import { findImporter } from '../utils/fn-util-project.js';

const SOCKET_ADAPTERS = [
    '@socket.io/redis-adapter',
    '@socket.io/redis-streams-adapter',
    '@socket.io/postgres-adapter',
    '@socket.io/mongo-adapter',
    '@socket.io/cluster-adapter',
    'socket.io-redis',
];
const FILE_MODULES = ['fs', 'node:fs', 'fs/promises', 'node:fs/promises', 'fs-extra'];
const FILE_WRITE = /(^|\.)(writeFile|writeFileSync|createWriteStream|outputFile)$/;
const SAVED_FOLDER = /uploads?\b|upload(s)?(Dir|Path|Folder)|\bpublic\//i;
const STORAGE_FILE = /(storage|uploads?)[^/]*$/i;
const MAX_PATH_DEPTH = 3;
const TEMPORARY = /te?mp/i;
const CRON_MODULES = ['node-cron', 'cron', 'node-schedule', '@nestjs/schedule', 'croner'];
const CRON_CALL = /(^|\.)(schedule|scheduleJob|CronJob|Cron|Interval)$/;

interface Call {
    callee: string;
    args: Node[];
    node: Node;
}

type ScalingIssue = Pick<Issue, 'id' | 'rule' | 'title' | 'current' | 'required' | 'fix'>;

const MEMORY_SESSIONS: ScalingIssue = {
    id: 'memory-sessions',
    rule: 12,
    title: 'Sessions are stored in memory',
    current: 'express-session without a store',
    required: 'A shared store, such as connect-redis',
    fix: 'Add a "store" option with connect-redis and REDIS_URL.',
};
const LOCAL_UPLOADS: ScalingIssue = {
    id: 'local-uploads',
    rule: 13,
    title: 'Uploads are stored on the local disk',
    current: 'multer writes files to a folder',
    required: 'Shared storage, such as S3',
    fix: 'Use multer.memoryStorage() or multer-s3, and store the file in S3.',
};
const LOCAL_FILES: ScalingIssue = {
    ...LOCAL_UPLOADS,
    title: 'Files are stored on the local disk',
    current: 'The code writes files to a folder of the app',
    fix: 'Store the file in S3, and read it from there.',
};
const CRON_JOB: ScalingIssue = {
    id: 'cron-in-web-server',
    rule: 14,
    title: 'A scheduled job runs in the web server',
    current: 'Every copy of the app runs the job',
    required: 'One worker process that runs every scheduled job',
    // FlareNet hosts one worker, but no scripts that run on a schedule.
    fix:
        'Keep the schedule in the code, and load it only in the worker. Without a worker, add ' +
        'one "worker" script to package.json that starts it. Do not write one script per job.',
};
const SOCKET_SERVER: ScalingIssue = {
    id: 'socket-without-adapter',
    rule: 15,
    title: 'Socket.IO has no shared adapter',
    current: 'Each copy only reaches its own users',
    required: '@socket.io/redis-adapter',
    fix: 'Add @socket.io/redis-adapter with REDIS_URL.',
};
// Other drivers have a low limit by default.
const LARGE_POOL: ScalingIssue = {
    id: 'connection-pool',
    rule: 16,
    title: 'The database connection pool is too large',
    current: 'mongoose opens up to 100 connections per copy',
    required: 'maxPoolSize: 10',
    fix: 'Add { maxPoolSize: 10 } to mongoose.connect().',
};

/** Rules 12 to 16: the app works correctly with more than one copy. */
export function checkScaling({ project }: ProjectFacts): CheckResult {
    const hasAdapter = SOCKET_ADAPTERS.some((name) => findImporter(project, name));
    const issues = project.sources.flatMap((source) => {
        const calls = findCalls(source);
        const report = (issue: ScalingIssue, matches: (call: Call) => boolean) =>
            calls.filter(matches).map((call) => toIssue(issue, source, call.node));

        return [
            ...(hasSessionStore(source) ? [] : report(MEMORY_SESSIONS, isMemorySession(source))),
            ...report(LOCAL_UPLOADS, isLocalUpload(source)),
            ...report(LOCAL_FILES, isLocalFile(source)),
            ...(project.workerFiles.has(source.path) ? [] : report(CRON_JOB, isCronJob(source))),
            ...(hasAdapter ? [] : report(SOCKET_SERVER, isSocketServer(source))),
            ...report(LARGE_POOL, isLargePool(source)),
        ];
    });
    return checkResult([...issues, ...findSeveralPrismaClients(project.sources)], 'Safe to scale');
}

// A second session without a store is usually the fallback for local development.
function hasSessionStore(source: SourceFile): boolean {
    const names = localNames(source, 'express-session');
    return findCalls(source).some(
        ({ callee, args: [options] }) =>
            names.includes(callee) && propertiesOf(options).has('store'),
    );
}

function isMemorySession(source: SourceFile): (call: Call) => boolean {
    const names = localNames(source, 'express-session');
    return ({ callee, args: [options] }) =>
        names.includes(callee) &&
        options?.type === 'ObjectExpression' &&
        !propertiesOf(options).has('store');
}

function isLocalUpload(source: SourceFile): (call: Call) => boolean {
    const names = localNames(source, 'multer');
    return ({ callee, args: [options] }) =>
        names.some((name) => callee === `${name}.diskStorage`) ||
        (names.includes(callee) && propertiesOf(options).has('dest'));
}

function isLocalFile(source: SourceFile): (call: Call) => boolean {
    const modules = FILE_MODULES.flatMap((name) => localNames(source, name));

    return ({ callee, args: [target] }) => {
        if (!target) return false;
        const isWrite = FILE_WRITE.test(callee) && modules.includes(callee.split('.')[0]);
        if (!isWrite && !callee.endsWith('.mv')) return false;

        const path = pathText(source, target);
        if (TEMPORARY.test(path)) return false;
        return SAVED_FOLDER.test(path) || STORAGE_FILE.test(source.path);
    };
}

// Each variable counts once, because repeated names make the work grow with every step.
function pathText(source: SourceFile, target: Node): string {
    const found = new Set([target]);
    const seen = new Set<string>();
    let nodes = [target];
    for (let depth = 0; depth < MAX_PATH_DEPTH; depth++) {
        const names = new Set(nodes.flatMap(identifiersIn).filter((name) => !seen.has(name)));
        if (names.size === 0) break;
        names.forEach((name) => seen.add(name));
        nodes = source.nodes.flatMap((item) => {
            if (item.type !== 'VariableDeclarator' || item.id.type !== 'Identifier') return [];
            return item.init && names.has(item.id.name) ? [item.init] : [];
        });
        nodes.forEach((node) => found.add(node));
    }
    return [...found].map(({ start, end }) => source.content.slice(start ?? 0, end ?? 0)).join(' ');
}

function identifiersIn(node: Node): string[] {
    return [...descendants(node)].flatMap((item) => (item.type === 'Identifier' ? item.name : []));
}

function isCronJob(source: SourceFile): (call: Call) => boolean {
    const usesCron = CRON_MODULES.some((name) => importsModule(source, name));
    return ({ callee }) => usesCron && CRON_CALL.test(callee);
}

function isSocketServer(source: SourceFile): (call: Call) => boolean {
    const servers = localNames(source, 'socket.io', 'Server');
    const modules = localNames(source, 'socket.io').filter((name) => !servers.includes(name));
    const names = [...servers, ...modules, ...modules.map((name) => `${name}.Server`)];
    return ({ callee }) => names.includes(callee);
}

// Options in a variable are not checked, because they can contain the limit.
function isLargePool(source: SourceFile): (call: Call) => boolean {
    const names = localNames(source, 'mongoose').map((name) => `${name}.connect`);
    return ({ callee, args: [, options] }) =>
        names.includes(callee) &&
        (!options || options.type === 'ObjectExpression') &&
        !propertiesOf(options).has('maxPoolSize');
}

function findSeveralPrismaClients(sources: SourceFile[]): Issue[] {
    const clients = sources.flatMap((source) => {
        const names = localNames(source, '@prisma/client', 'PrismaClient');
        const client = findCalls(source).find(
            ({ callee, node }) => node.type === 'NewExpression' && names.includes(callee),
        );
        return client ? [{ source, node: client.node }] : [];
    });
    if (clients.length < 2) return [];

    const issue: ScalingIssue = {
        id: 'several-prisma-clients',
        rule: 16,
        title: 'The app opens several connection pools',
        current: `${clients.length} files create a PrismaClient`,
        required: 'One PrismaClient for the whole app',
        fix: 'Create PrismaClient in one file, and import it everywhere else.',
    };
    return [toIssue(issue, clients[1].source, clients[1].node)];
}

function findCalls(source: SourceFile): Call[] {
    const calls: Call[] = [];
    for (const node of source.nodes) {
        if (node.type !== 'CallExpression' && node.type !== 'NewExpression') continue;
        calls.push({ callee: nameOf(node.callee), args: node.arguments, node });
    }
    return calls;
}

function toIssue(issue: ScalingIssue, source: SourceFile, node: Node): Issue {
    const line = lineOf(node);
    const id = `${issue.id}-${source.path}-${line}`;
    return { ...issue, id, severity: 'scaling', file: source.path, line };
}
