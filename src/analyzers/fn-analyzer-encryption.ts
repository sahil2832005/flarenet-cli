import { canConnect, isSql, standardUrlName } from '../detectors/fn-detector-services.js';
import type { Project, SourceFile } from '../types/fn-type-project.js';
import type {
    CheckResult,
    EnvRead,
    Issue,
    ProjectFacts,
    Service,
    ServiceType,
} from '../types/fn-type-scan.js';
import {
    ancestorsOf,
    lineOf,
    nameOf,
    propertiesOf,
    stringValue,
    unwrap,
} from '../utils/fn-util-ast.js';
import type { Node } from '../utils/fn-util-ast.js';

const ON = /^(true|1|yes|on|require)$/i;
const OFF = /^(false|0|no|off|disable|disabled)$/i;

// Variables that turn encryption on or off, such as DATABASE_SSL or REDIS_TLS.
const SWITCH = /(^|_)(SSL|TLS)(_?(MODE|ENABLED|REQUIRED))?$/i;
const OTHER_SERVICE = /SMTP|MAIL|HTTPS?|SERVER/i;

/** Rule 9: the service URL decides about encryption. The code does not force it. */
export function checkEncryption({ project, envReads, services }: ProjectFacts): CheckResult {
    const issues = services.flatMap((service): Issue[] => {
        if (isOffByDefault(project, envReads, service.type)) return [];
        const places = project.sources.flatMap((source) =>
            findForcedEncryption(source, service).map((node) => ({ source, node })),
        );
        return places.length > 0 ? [encryptionIssue(service, services, places)] : [];
    });
    return { issues, passed: [] };
}

function encryptionIssue(
    { type }: Service,
    services: Service[],
    places: Array<{ source: SourceFile; node: Node }>,
): Issue {
    const [{ source, node }] = places;
    const option = node.type === 'ObjectProperty' ? nameOf(node.key) : 'ssl';
    return {
        id: `forced-encryption-${type}`,
        rule: 9,
        severity: 'critical',
        title: `The ${type} connection forces encryption in the code`,
        file: source.path,
        line: lineOf(node),
        files: [...new Set(places.map((place) => place.source.path))],
        current: `A fixed "${option}" setting`,
        required: `${standardUrlName(type, services)} decides whether the connection is encrypted`,
        fix:
            `Remove the "${option}" setting of this connection, and the code that only builds it. ` +
            'The URL that FlareNet sets has the right setting.',
    };
}

function findForcedEncryption(source: SourceFile, { type, env }: Service): Node[] {
    const options = isSql(type) ? ['ssl'] : type === 'redis' ? ['tls'] : ['tls', 'ssl'];
    const connects = canConnect(source, type);
    return source.nodes.filter((node) => {
        if (node.type !== 'ObjectProperty' || !options.includes(nameOf(node.key))) return false;
        if (isOff(node.value)) return false;
        // The code uses separate settings only when the URL is missing, and FlareNet sets it.
        if (env !== null && hasHost(source.parents.get(node))) return false;
        return connects || (isSql(type) && isInDialectOptions(source, node));
    });
}

function hasHost(options: Node | undefined): boolean {
    return propertiesOf(options).has('host');
}

// Sequelize settings are often a plain object, in a file that imports no library.
function isInDialectOptions(source: SourceFile, node: Node): boolean {
    for (const parent of ancestorsOf(source, node)) {
        if (parent.type === 'ObjectProperty' && nameOf(parent.key) === 'dialectOptions')
            return true;
    }
    return false;
}

function isOff(value: Node): boolean {
    const node = unwrap(value);
    if (node.type === 'BooleanLiteral') return !node.value;
    if (node.type === 'NullLiteral' || nameOf(node) === 'undefined') return true;
    return OFF.test(stringValue(node) ?? '');
}

// A switch that is off until the user turns it on does not break the connection.
function isOffByDefault(project: Project, envReads: EnvRead[], type: ServiceType): boolean {
    const switches = envReads.filter(({ name }) => isSwitchOf(name, type));
    if (switches.some(({ fallback }) => OFF.test(fallback ?? ''))) return true;

    const names = new Set(switches.map(({ name }) => name));
    const tests = project.sources.flatMap(({ nodes }) =>
        nodes.flatMap((node) => findTest(node, names)),
    );
    return tests.length > 0 && tests.every((isOnTest) => isOnTest);
}

function isSwitchOf(name: string, type: ServiceType): boolean {
    if (!SWITCH.test(name) || OTHER_SERVICE.test(name)) return false;
    if (type === 'redis') return /REDIS|VALKEY/i.test(name);
    return isSql(type) ? !/REDIS|VALKEY|MONGO/i.test(name) : !/REDIS|VALKEY/i.test(name);
}

// Returns true for DB_SSL === 'true' and DB_SSL ? {} : false, and false for DB_SSL !== 'false'.
function findTest(node: Node, names: Set<string>): boolean[] {
    const isSwitch = (value: Node) => names.has(nameOf(value).split('.').at(-1) ?? '');
    if (node.type === 'BinaryExpression' && isSwitch(node.left)) {
        const isEqual = node.operator === '===' || node.operator === '==';
        return [isEqual && ON.test(stringValue(node.right) ?? '')];
    }
    if (node.type === 'ConditionalExpression' && isSwitch(node.test)) return [true];
    return [];
}
