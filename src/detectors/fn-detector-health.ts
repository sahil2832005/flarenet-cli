import type { Project, SourceFile } from '../types/fn-type-project.js';
import type { Detection } from '../types/fn-type-scan.js';
import type { Node } from '../utils/fn-util-ast.js';
import { importsModule, nameOf, propertiesOf, stringValue, unwrap } from '../utils/fn-util-ast.js';
import { createTextReader, type TextReader } from '../utils/fn-util-constants.js';
import { AUTOLOADERS, findImporter } from '../utils/fn-util-project.js';
import { detectFramework } from './fn-detector-support.js';

export const DEFAULT_HEALTH_PATH = '/health';

// Best match first. "ready" is last, because it fails when the database is down.
const HEALTH_NAMES = [
    'health',
    'healthz',
    'healthcheck',
    'health-check',
    '_health',
    'livez',
    'live',
    'ping',
    'status',
    'readyz',
    'ready',
];
// "ping" and "status" are common names for other routes, such as /auth/status.
const HEALTH_PATH =
    /^\/?(([\w-]+\/)*(healthz|health|healthcheck|health-check|_health|livez|readyz)(\/(live|ready))?|((api|v\d+)\/)*(ping|status))\/?$/;
const ROUTE_METHOD = /\.(get|all|use|head)$/;
const ROUTER_FACTORY = /(^|\.)Router$/;
const APP_MODULES = ['fastify', 'express', 'koa'];
const MAX_MOUNT_DEPTH = 4;

interface Route {
    node?: Node;
    path: string;
    /** False when the full path depends on code that the scan cannot follow. */
    certain: boolean;
}

interface Mount {
    node: Node;
    file: string;
    receiver: string;
    /** Null when the code does not show it. */
    prefix: string | null;
    /** Id of the mounted router, from routerId(). */
    target: string;
}

/** Finds the path of the health route. */
export function detectHealth(project: Project): Detection<string | null> {
    const textOf = createTextReader(project.sources);
    const mounts = project.sources.flatMap((source) => findMounts(project, source, textOf));
    const hasFramework = detectFramework(project) !== 'Node.js';
    const routerFiles = project.sources
        .filter((source) => findRouters(source, textOf).size > 0)
        .map(({ path }) => path);
    // app.use('/health', router) only adds a prefix. The router has the routes.
    const routerMounts = new Set(
        mounts
            .filter(({ target }) => target.includes('#') || routerFiles.includes(target))
            .map(({ node }) => node),
    );
    const isAutoloaded = AUTOLOADERS.some((name) => findImporter(project, name));
    const globalPrefix = findGlobalPrefix(project);
    const routes = project.sources
        .flatMap((source) => [
            ...findRoutes(source, mounts, textOf, isAutoloaded).filter(
                ({ node }) => !node || !routerMounts.has(node),
            ),
            ...(hasFramework ? [] : findUrlChecks(source)),
            ...findNestRoutes(source, globalPrefix),
        ])
        .sort((a, b) => rankOf(a) - rankOf(b));
    const best = routes.find((route) => route.certain) ?? routes[0];

    if (!best) return { value: null, questions: [] };
    if (best.certain) return { value: best.path, questions: [] };
    return {
        value: best.path,
        questions: [
            {
                field: 'health',
                message:
                    'The app adds a prefix or a version that the code does not show. ' +
                    'What is the full path of the health route?',
                options: [...new Set(routes.map((route) => route.path))],
            },
        ],
    };
}

function rankOf(route: Route): number {
    return HEALTH_NAMES.indexOf(route.path.split('/').filter(Boolean).at(-1) ?? '');
}

function findRoutes(
    source: SourceFile,
    mounts: Mount[],
    textOf: TextReader,
    isAutoloaded: boolean,
): Route[] {
    const routers = findRouters(source, textOf);
    const isMounted = mounts.some((mount) => mount.target === source.path);

    // A loader can add a prefix that comes from the name of the folder.
    const isCertain = !isAutoloaded || isMounted || /\.listen\(/.test(source.content);
    const apps = isCertain ? new Set<string>() : findLoadingApps(source);

    return source.nodes.flatMap((node): Route[] => {
        const routePath = routePathOf(source, node, textOf);
        if (routePath === null) return [];

        const receiver = receiverOf(node);
        const own = routers.get(receiver) ?? '';
        const isRouter = routers.has(receiver) || isMounted;
        const prefixes = isRouter ? findPrefixes(source.path, receiver, mounts) : [''];
        const routes = prefixes.map((prefix) => ({
            node,
            path: join(prefix, own, routePath),
            certain: isCertain || apps.has(receiver),
        }));
        const candidates =
            routes.length > 0 ? routes : [{ node, path: join(own, routePath), certain: false }];
        return candidates.filter(({ path }) => HEALTH_PATH.test(path));
    });
}

// Names the apps of a file that starts the loader. Their own routes get no prefix.
// Covers const app = fastify(options).withTypeProvider().
function findLoadingApps(source: SourceFile): Set<string> {
    const apps = new Set<string>();
    if (!AUTOLOADERS.some((name) => importsModule(source, name))) return apps;
    for (const node of source.nodes) {
        if (node.type !== 'VariableDeclarator' || !node.init) continue;
        let init = unwrap(node.init);
        while (init.type === 'CallExpression' && init.callee.type === 'MemberExpression') {
            init = init.callee.object;
        }
        if (init.type !== 'CallExpression' && init.type !== 'NewExpression') continue;
        const module = importedModule(source, init.callee);
        if (module && APP_MODULES.includes(module)) apps.add(nameOf(node.id));
    }
    return apps;
}

// Covers app.get('/health') and fastify.route({ url: '/health' }).
function routePathOf(source: SourceFile, node: Node, textOf: TextReader): string | null {
    if (node.type === 'CallExpression') {
        const callee = nameOf(node.callee);
        // Covers router.route('/health').get(handler).
        const isChained = callee.endsWith('.route');
        if (isChained || (ROUTE_METHOD.test(callee) && node.arguments.length > 1)) {
            return textOf(source, node.arguments[0]);
        }
        return null;
    }
    if (node.type === 'ObjectProperty' && nameOf(node.key) === 'url') {
        return textOf(source, node.value);
    }
    return null;
}

// Covers req.url === '/health' in a plain http server. In a framework, middleware uses this
// check to skip the health route, so it does not prove that the route exists.
function findUrlChecks(source: SourceFile): Route[] {
    return source.nodes.flatMap((node) => {
        if (node.type !== 'BinaryExpression') return [];
        if (!/\.(url|pathname|path)$/.test(nameOf(node.left))) return [];
        const path = stringValue(node.right) ?? '';
        return HEALTH_PATH.test(path) ? [{ path, certain: true }] : [];
    });
}

// Maps the routers of a file to their own prefix, as in new Router({ prefix: '/api' }).
function findRouters(source: SourceFile, textOf: TextReader): Map<string, string> {
    const routers = new Map<string, string>();
    for (const node of source.nodes) {
        if (node.type !== 'VariableDeclarator') continue;
        const { init } = node;
        if (init?.type !== 'CallExpression' && init?.type !== 'NewExpression') continue;
        if (!ROUTER_FACTORY.test(nameOf(init.callee))) continue;
        const prefix = propertiesOf(init.arguments[0]).get('prefix');
        routers.set(nameOf(node.id), textOf(source, prefix) ?? '');
    }
    return routers;
}

function routerId(file: string, name: string): string {
    return `${file}#${name}`;
}

// Covers app.use('/api', router) and fastify.register(routes, { prefix: '/api' }).
function findMounts(project: Project, source: SourceFile, textOf: TextReader): Mount[] {
    const mounts: Mount[] = [];
    const routers = findRouters(source, textOf);
    for (const node of source.nodes) {
        if (node.type !== 'CallExpression' || !/\.(use|register)$/.test(nameOf(node.callee)))
            continue;

        const [first, second] = node.arguments;
        const option = propertiesOf(second).get('prefix');
        const isPath =
            node.arguments.length > 1 &&
            !importedModule(source, first) &&
            !routers.has(localName(first));
        const prefix = option || isPath ? textOf(source, option ?? first) : '';
        for (const argument of node.arguments) {
            const local = localName(argument);
            const module = importedModule(source, argument);
            const target = routers.has(local)
                ? routerId(source.path, local)
                : module && project.resolve(source.path, module).file;
            if (!target) continue;
            mounts.push({ node, file: source.path, receiver: receiverOf(node), prefix, target });
        }
    }
    return mounts;
}

function importedModule(source: SourceFile, node: Node): string | null {
    if (node.type === 'CallExpression' && nameOf(node.callee) === 'require') {
        return stringValue(node.arguments[0]);
    }
    const local = localName(node);
    const match = source.imports.find(({ names }) => names.some((name) => name.local === local));
    return local && match ? match.module : null;
}

// Returns the first name in router, router.routes() and createRouter().
function localName(node: Node): string {
    return nameOf(node.type === 'CallExpression' ? node.callee : node).split('.')[0];
}

// Follows the mounts of a router up to the app. Returns nothing when they cannot be followed.
function findPrefixes(file: string, router: string, mounts: Mount[], depth = 0): string[] {
    if (depth > MAX_MOUNT_DEPTH) return [];
    const ids = [routerId(file, router), file];
    const own = mounts.filter(
        ({ target, file: from }) => ids.includes(target) && (target !== file || from !== file),
    );
    if (own.some(({ prefix }) => prefix === null)) return [];

    return own.flatMap((mount) => {
        const isRouter = /router|routes/i.test(mount.receiver);
        const parents = isRouter
            ? findPrefixes(mount.file, mount.receiver, mounts, depth + 1)
            : [''];
        return parents.map((parent) => join(parent, mount.prefix ?? ''));
    });
}

// Covers @Controller('health') with @Get(), and setGlobalPrefix('api').
function findNestRoutes(source: SourceFile, globalPrefix: GlobalPrefix): Route[] {
    const routes: Route[] = [];
    const { prefix, certain } = globalPrefix;

    for (const node of source.nodes) {
        if (node.type !== 'ClassDeclaration') continue;
        const controller = decoratorPath(node, 'Controller');
        if (controller === null) continue;

        for (const member of node.body.body) {
            const route = decoratorPath(member, 'Get');
            if (route === null || !HEALTH_PATH.test(join(controller, route))) continue;
            routes.push({ path: join(prefix, join(controller, route)), certain });
        }
    }
    return routes;
}

type GlobalPrefix = Route & { prefix: string };

function findGlobalPrefix(project: Project): GlobalPrefix {
    let prefix = '';
    let certain = true;
    for (const source of project.sources) {
        for (const node of source.nodes) {
            if (node.type !== 'CallExpression') continue;
            const callee = nameOf(node.callee);
            if (callee.endsWith('.enableVersioning')) certain = false;
            if (!callee.endsWith('.setGlobalPrefix')) continue;
            const excluded = source.content.slice(node.arguments[1]?.start ?? 0, node.end ?? 0);
            const isExcluded = node.arguments.length > 1 && /health|ping|live|ready/.test(excluded);
            prefix = isExcluded ? '' : (stringValue(node.arguments[0]) ?? '');
            if (!prefix && !isExcluded) certain = false;
        }
    }
    return { path: prefix, prefix, certain };
}

function decoratorPath(node: Node, name: string): string | null {
    const decorators = 'decorators' in node ? (node.decorators ?? []) : [];
    for (const { expression } of decorators as Array<{ expression: Node }>) {
        if (expression.type !== 'CallExpression' || nameOf(expression.callee) !== name) continue;
        const [argument] = expression.arguments;
        const path = propertiesOf(argument).get('path') ?? argument;
        const first = path?.type === 'ArrayExpression' ? path.elements[0] : path;
        return stringValue(first) ?? '';
    }
    return null;
}

function receiverOf(call: Node): string {
    if (call.type !== 'CallExpression') return '';
    return nameOf(call.callee).split('.').slice(0, -1).join('.');
}

function join(...parts: string[]): string {
    return `/${parts.join('/').split('/').filter(Boolean).join('/')}`;
}
