import type { Project } from '../types/fn-type-project.js';
import type { EnvRead, Question, Service, ServiceType } from '../types/fn-type-scan.js';
import { findImporter } from '../utils/fn-util-project.js';
import { findTemplateValues } from './fn-detector-env-reads.js';
import { isKnownDriver } from './fn-detector-services.js';

type Hint = { type: ServiceType; reason: string; file: string };

// Package names that suggest a driver, for drivers that are not on our lists.
const DRIVER_NAMES: Record<ServiceType, RegExp> = {
    postgres: /(^|[-/@])(pg|postgres|postgresql|psql)([-/]|$)/i,
    mysql: /mysql|mariadb/i,
    mongodb: /mongo/i,
    redis: /redis|valkey|keydb/i,
};

// Packages that work with a driver but are not one.
const DRIVER_HELPERS =
    /^@types\/|mock|memory-server|testcontainers|hstore|format|connection-string|paginate|autopopulate|validator|sequence|slug|lean|delete|aggregate|-store$|-session$/i;

const URL_SCHEMES: Record<string, ServiceType> = {
    postgres: 'postgres',
    postgresql: 'postgres',
    mysql: 'mysql',
    mariadb: 'mysql',
    mongodb: 'mongodb',
    'mongodb+srv': 'mongodb',
    redis: 'redis',
    rediss: 'redis',
};

const COMPOSE_FILE = /(^|\/)(docker-)?compose[^/]*\.ya?ml$/;
const COMPOSE_IMAGE = /^[ \t]*image:[ \t]*["']?([\w./:-]+)/gm;
const IMAGES: Array<[RegExp, ServiceType]> = [
    [/(^|\/)(postgres|postgresql|postgis|timescaledb)(:|$)/, 'postgres'],
    [/(^|\/)(mysql|mariadb|percona)(:|$)/, 'mysql'],
    [/(^|\/)(mongo|mongodb)(:|$)/, 'mongodb'],
    [/(^|\/)(redis|redis-stack|valkey|keydb)(:|$)/, 'redis'],
];

// Variables that only one kind of service uses. DB_HOST could belong to any database.
const OWN_VARIABLES: Record<ServiceType, RegExp> = {
    postgres: /(^|_)(POSTGRES|POSTGRESQL|PG)_?(URL|URI|HOST)$/,
    mysql: /(^|_)(MYSQL|MARIADB)_?(URL|URI|HOST)$/,
    mongodb: /(^|_)(MONGO|MONGODB)_?(URL|URI|HOST)$/,
    redis: /(^|_)(REDIS|VALKEY)_?(URL|URI|HOST)$/,
};

/**
 * Finds signs of a service that the detectors did not find, such as a driver that is not on
 * our lists. Each one becomes a question, never a service, so that nothing is created by guess.
 */
export function findServiceHints(
    project: Project,
    envReads: EnvRead[],
    services: Service[],
    questions: Question[],
): Question[] {
    const covered = new Set<string>(services.map(({ type }) => type));
    for (const { field, options } of questions) {
        if (field.startsWith('needs.')) covered.add(field.split('.')[1]);
        if (field === 'needs') options.forEach((option) => covered.add(option));
    }

    const hints = [
        ...findUnknownDrivers(project),
        ...findTemplateUrls(project, envReads, services),
        ...findComposeServices(project, envReads),
    ];
    const byType = new Map<ServiceType, Hint>();
    for (const hint of hints) {
        if (!covered.has(hint.type) && !byType.has(hint.type)) byType.set(hint.type, hint);
    }

    return [...byType].map(([type, { reason, file }]) => ({
        field: `needs.${type}`,
        message: `${reason}, but no known ${type} driver is used. Does the app need ${type}?`,
        options: ['yes', 'no'],
        evidence: { yes: file },
    }));
}

function findUnknownDrivers(project: Project): Hint[] {
    const packages = Object.keys(project.pkg.dependencies ?? {}).filter(
        (name) => !isKnownDriver(name) && !DRIVER_HELPERS.test(name),
    );
    return packages.flatMap((name): Hint[] => {
        const type = (Object.keys(DRIVER_NAMES) as ServiceType[]).find((item) =>
            DRIVER_NAMES[item].test(name),
        );
        const importer = type && findImporter(project, name);
        if (!type || !importer) return [];
        return [{ type, reason: `${importer.path} imports "${name}"`, file: importer.path }];
    });
}

// Covers DATABASE_URL=postgres://user:pass@localhost/app in .env.example.
function findTemplateUrls(project: Project, envReads: EnvRead[], services: Service[]): Hint[] {
    const read = new Set(envReads.map(({ name }) => name));
    // A template can be older than the code. A variable that a service uses is that service's.
    const used = new Set(services.map(({ env }) => env));
    return findTemplateValues(project).flatMap(({ name, value, file }): Hint[] => {
        const scheme = /^([\w+]+):\/\//.exec(value)?.[1]?.toLowerCase() ?? '';
        const type = URL_SCHEMES[scheme];
        if (!type || !read.has(name) || used.has(name)) return [];
        return [{ type, reason: `${file} sets ${name} to a ${type} URL`, file }];
    });
}

// An image in Docker Compose is often only for local development. It counts only together
// with a variable and a package of the same service.
function findComposeServices(project: Project, envReads: EnvRead[]): Hint[] {
    const images = [...project.configs]
        .filter(([file]) => COMPOSE_FILE.test(file))
        .flatMap(([file, content]) =>
            [...content.matchAll(COMPOSE_IMAGE)].map(([, image]) => ({ file, image })),
        );

    return images.flatMap(({ file, image }): Hint[] => {
        const type = IMAGES.find(([pattern]) => pattern.test(image))?.[1];
        if (!type) return [];
        const connects = envReads.some(({ name }) => OWN_VARIABLES[type].test(name));
        const hasPackage = Object.keys(project.pkg.dependencies ?? {}).some((name) =>
            DRIVER_NAMES[type].test(name),
        );
        if (!connects || !hasPackage) return [];
        return [{ type, reason: `${file} runs ${image} and the code reads its URL`, file }];
    });
}
