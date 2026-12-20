import type { Project } from '../types/fn-type-project.js';
import type {
    Detection,
    DynamicEnvRead,
    EnvRead,
    FlarenetConfig,
    Question,
    Service,
} from '../types/fn-type-scan.js';
import { findTemplateNames } from './fn-detector-env-reads.js';

type EnvConfig = FlarenetConfig['env'];

// FlareNet sets PORT and NODE_ENV. The operating system sets the others.
const PLATFORM_NAMES =
    /^(PORT|NODE_ENV|HOME|PATH|PWD|USER|SHELL|TZ|CI|HOSTNAME|NODE_OPTIONS|npm_.*)$/;

// Parts of a connection that the service URL replaces.
const CONNECTION_PARTS =
    /^(\w+_)?(DB|DATABASE|POSTGRES|POSTGRESQL|PG|MYSQL|MONGO|MONGODB|REDIS)_?(HOST|PORT|USER|USERNAME|PASS|PASSWORD|NAME|DATABASE|DB)$/;

// Secrets that only the app itself uses, so any random value works.
// Encryption keys are not here, because they often need an exact length.
const GENERATED_SECRETS = [
    /^(SECRET|SECRET_KEY|HASH_SECRET|HASH_SALT|APP_SECRET|APP_KEY|JWT_KEY)$/,
    /^(\w+_)?(JWT|SESSION|COOKIE|CSRF)(_\w+)?_(SECRET|SALT)(_KEY)?$/,
    /^(\w+_)?(JWT|SESSION|COOKIE)_?SECRET$/,
    /^(ACCESS|REFRESH|AUTH|RESET|VERIFY)?_?TOKEN_SECRET(_KEY)?$/,
    /^(ACCESS|REFRESH)_SECRET$/,
    /^(BETTER_|NEXT)?_?AUTH_SECRET$/,
];

/** Lists the variables that FlareNet generates or asks the user for. */
export function detectEnv(
    project: Project,
    envReads: EnvRead[],
    services: Service[],
    dynamicReads: DynamicEnvRead[] = [],
): Detection<EnvConfig> {
    const serviceNames = new Set(services.map(({ env }) => env));
    const isHandled = (name: string) => isPlatformName(name) || serviceNames.has(name);

    const readsByName = new Map<string, EnvRead[]>();
    for (const read of envReads) {
        const known = readsByName.get(read.name);
        if (known) known.push(read);
        else readsByName.set(read.name, [read]);
    }
    const env: EnvConfig = {};
    for (const name of [...readsByName.keys()].sort()) {
        if (!isHandled(name)) env[name] = describe(name, readsByName.get(name) ?? []);
    }

    const questions: Question[] = [];
    const unread = findTemplateNames(project).filter(
        (name) => !isHandled(name) && !readsByName.has(name),
    );
    if (unread.length > 0) {
        questions.push({
            field: 'env',
            message: 'The .env template lists variables that no code reads. Are they needed?',
            options: unread,
        });
    }
    if (dynamicReads.length > 0) {
        questions.push({
            field: 'env.dynamic',
            message:
                'The code reads variables by a name that it builds at runtime. ' +
                'Which of those variables does the app need?',
            options: dynamicReads.map(({ file, line }) => `${file}:${line}`),
        });
    }
    return { value: env, questions };
}

/** Returns true for a variable that FlareNet or the system sets, such as PORT or DB_HOST. */
export function isPlatformName(name: string): boolean {
    return PLATFORM_NAMES.test(name) || CONNECTION_PARTS.test(name);
}

/** Returns true for a secret that only the app itself uses, such as JWT_SECRET. */
export function isGeneratedSecret(name: string): boolean {
    return GENERATED_SECRETS.some((pattern) => pattern.test(name));
}

function describe(name: string, all: EnvRead[]): EnvConfig[string] {
    if (isGeneratedSecret(name)) return { from: 'generated' };
    const declared = all.filter((read) => read.declared);
    const reads = declared.length > 0 ? declared : all;
    return reads.every((read) => read.optional)
        ? { from: 'user', optional: true }
        : { from: 'user' };
}
