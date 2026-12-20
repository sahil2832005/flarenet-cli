import type { Project, SourceFile } from '../types/fn-type-project.js';
import type { Detection, EnvRead, Question, Service, ServiceType } from '../types/fn-type-scan.js';
import { importsModule, nameOf, stringValue } from '../utils/fn-util-ast.js';
import { findImporter, hasDependency } from '../utils/fn-util-project.js';

const DRIVERS: Record<ServiceType, string[]> = {
    postgres: [
        'pg',
        'postgres',
        'pg-promise',
        '@prisma/adapter-pg',
        '@neondatabase/serverless',
        '@vercel/postgres',
        'slonik',
        'pg-boss',
        'connect-pg-simple',
        '@fastify/postgres',
        '@mikro-orm/postgresql',
        'drizzle-orm/node-postgres',
        'drizzle-orm/postgres-js',
        'drizzle-orm/pg-core',
    ],
    mysql: [
        'mysql',
        'mysql2',
        'mysql2/promise',
        'mariadb',
        '@prisma/adapter-mariadb',
        '@fastify/mysql',
        '@mikro-orm/mysql',
        '@mikro-orm/mariadb',
        'drizzle-orm/mysql2',
        'drizzle-orm/mysql-core',
    ],
    mongodb: [
        'mongoose',
        'mongodb',
        '@nestjs/mongoose',
        '@typegoose/typegoose',
        'connect-mongo',
        '@fastify/mongodb',
        '@mikro-orm/mongodb',
    ],
    redis: [
        'ioredis',
        'redis',
        'bullmq',
        'bull',
        '@nestjs/bullmq',
        '@nestjs/bull',
        'connect-redis',
        'bee-queue',
        '@fastify/redis',
        '@nestjs-modules/ioredis',
        '@liaoliaots/nestjs-redis',
        '@keyv/redis',
        'rate-limit-redis',
        'cache-manager-redis-store',
        'cache-manager-redis-yet',
        'cache-manager-ioredis',
        'cache-manager-ioredis-yet',
        '@socket.io/redis-adapter',
        '@upstash/redis',
    ],
};

export const SQLITE_DRIVERS = [
    'sqlite3',
    'better-sqlite3',
    'sqlite',
    'node:sqlite',
    '@libsql/client',
];

/** Returns true for a package that this file already knows as a driver. */
export function isKnownDriver(name: string): boolean {
    return Object.values(DRIVERS).some((drivers) => drivers.includes(name));
}

/** The name of each service in messages. */
export const SERVICE_NAMES: Record<ServiceType, string> = {
    postgres: 'PostgreSQL',
    mysql: 'MySQL',
    mongodb: 'MongoDB',
    redis: 'Redis',
};

/** The variable that FlareNet sets for each service it creates. */
const STANDARD_URL_NAMES: Record<ServiceType, string> = {
    postgres: 'DATABASE_URL',
    mysql: 'DATABASE_URL',
    mongodb: 'MONGODB_URL',
    redis: 'REDIS_URL',
};

/** Returns true for a database that keeps its data in tables. */
export function isSql(type: ServiceType): boolean {
    return type === 'postgres' || type === 'mysql';
}

/** Returns the standard variable of a service. MySQL next to PostgreSQL gets its own. */
export function standardUrlName(type: ServiceType, services: Service[]): string {
    const hasPostgres = services.some((service) => service.type === 'postgres');
    return type === 'mysql' && hasPostgres ? 'MYSQL_URL' : STANDARD_URL_NAMES[type];
}

/** Drivers that only work with the cloud service of one vendor. */
export const VENDOR_DRIVERS = ['@neondatabase/serverless', '@vercel/postgres', '@upstash/redis'];

// A Map, because a name from the project can be one that every object has.
const DIALECTS = new Map<string, ServiceType>([
    ['postgres', 'postgres'],
    ['postgresql', 'postgres'],
    ['pg', 'postgres'],
    ['mysql', 'mysql'],
    ['mysql2', 'mysql'],
    ['mariadb', 'mysql'],
    ['mongodb', 'mongodb'],
]);

const DIALECT_PROPERTIES: Array<{ module: string; property: string }> = [
    { module: 'typeorm', property: 'type' },
    { module: '@nestjs/typeorm', property: 'type' },
    { module: 'sequelize', property: 'dialect' },
    { module: 'sequelize-typescript', property: 'dialect' },
    { module: '@nestjs/sequelize', property: 'dialect' },
    { module: 'knex', property: 'client' },
    { module: 'drizzle-kit', property: 'dialect' },
];
const DIALECT_FILES = /(^|\/)(knexfile|drizzle\.config|ormconfig)\.[mc]?[jt]s$/;

const URL_NAMES: Record<ServiceType, RegExp> = {
    postgres:
        /^(?!.*(MONGO|REDIS|MYSQL|SHADOW|TEST|DIRECT)).*(DATABASE|DB|POSTGRES|POSTGRESQL|PG)_?(CONNECTION_)?(URL|URI|STRING|DSN)$/,
    mysql: /^(?!.*(MONGO|REDIS|POSTGRES|SHADOW|TEST|DIRECT)).*(DATABASE|DB|MYSQL)_?(CONNECTION_)?(URL|URI|STRING|DSN)$/,
    mongodb:
        /^(?!.*(REDIS|POSTGRES|MYSQL|TEST)).*(MONGO|MONGODB|MONGOOSE|DATABASE|DB)_?(CONNECTION_)?(URL|URI|STRING|DSN)$/,
    redis: /^(?!.*TEST).*(REDIS|REDISCLOUD|VALKEY)(_TLS)?_?(CONNECTION_)?(URL|URI|STRING)$/,
};

const OPENS_CONNECTION =
    /\b(connect|createClient|createPool|createConnection|forRoot|forRootAsync)\(|new (Pool|Client|Redis|IORedis|Sequelize|DataSource|PrismaClient)\(/;

// Libraries that load the installed SQL driver by themselves.
const SQL_LIBRARIES = [
    'typeorm',
    '@nestjs/typeorm',
    'sequelize',
    'sequelize-typescript',
    '@nestjs/sequelize',
    'knex',
    'objection',
    'kysely',
];

const DATABASE_CHOICE =
    /^(\w+_)?(DB|DATABASE|TYPEORM|SEQUELIZE)_(TYPE|DIALECT|DRIVER|CLIENT|CONNECTION)$/;
const DATABASE_TYPES: ServiceType[] = ['postgres', 'mysql', 'mongodb'];

// Preferred over longer names, such as REPORTS_DATABASE_URL.
const COMMON_URL_NAME =
    /^(DATABASE|DB|POSTGRES|POSTGRESQL|PG|MYSQL|MONGO|MONGODB|REDIS)_(CONNECTION_)?(URL|URI|STRING)$/;

/** Finds the databases and caches that the production code uses. */
export function detectServices(project: Project, envReads: EnvRead[]): Detection<Service[]> {
    const evidence = new Map<ServiceType, string>();
    const sideOnly = new Map<ServiceType, string>();
    const prisma = findPrismaDatabase(project);

    if (prisma) evidence.set(prisma.type, prisma.file);
    for (const { type, file } of findDialects(project)) {
        if (!evidence.has(type)) evidence.set(type, file);
    }
    for (const type of Object.keys(DRIVERS) as ServiceType[]) {
        const importer = findConnection(project, DRIVERS[type]);
        if (!importer || evidence.has(type)) continue;
        if (project.sideFiles.has(importer.path)) sideOnly.set(type, importer.path);
        else evidence.set(type, importer.path);
    }

    const libraryDriver = findLibraryDriver(project);
    if (libraryDriver && !evidence.has('postgres') && !evidence.has('mysql')) {
        evidence.set(libraryDriver.type, libraryDriver.file);
    }

    const choice = findDatabaseChoice(project, evidence, envReads);
    if (choice) DATABASE_TYPES.forEach((type) => evidence.delete(type));

    const questions = choice ? [choice] : findUnusedDrivers(project, evidence, sideOnly);
    for (const [type, file] of sideOnly) {
        questions.push({
            field: `needs.${type}`,
            message: `Only a side script uses ${type} (${file}). Does the app need it?`,
            options: ['yes', 'no'],
            evidence: { yes: file },
        });
    }
    const services = [...evidence].map(([type, file]): Service => {
        if (prisma?.type === type && prisma.env) return { type, evidence: file, env: prisma.env };

        const names = findUrlNames(type, envReads);
        if (names.length > 1) {
            questions.push({
                field: `needs.${type}.env`,
                message: `Which variable holds the ${type} connection URL?`,
                options: names,
            });
        }
        return { type, evidence: file, env: names[0] ?? null };
    });

    const sqlite = findSpareSqlite(project, evidence);
    if (sqlite) questions.push(sqlite);

    const shared = findSharedDatabase(services);
    if (!shared) return { value: services, questions };
    return {
        value: services.filter(({ type }) => !DATABASE_TYPES.includes(type)),
        questions: [...questions, shared],
    };
}

// SQLite next to another SQL database is often only for local development.
function findSpareSqlite(project: Project, evidence: Map<ServiceType, string>): Question | null {
    const usesSql = evidence.has('postgres') || evidence.has('mysql');
    const usesSqlite = SQLITE_DRIVERS.some((name) => findImporter(project, name));
    if (!usesSql || !usesSqlite) return null;
    return {
        field: 'needs.sqlite',
        message:
            'The code can also use SQLite, which FlareNet does not host. Is it only a local option?',
        options: ['yes', 'no'],
    };
}

// One URL cannot point to two kinds of database.
function findSharedDatabase(services: Service[]): Question | null {
    const databases = services.filter(({ type }) => DATABASE_TYPES.includes(type));
    const names = databases.map(({ env }) => env).filter((env) => env !== null);
    if (new Set(names).size === names.length) return null;
    return {
        field: 'needs',
        message: `Several databases use ${names[0]}. Which one does the app use?`,
        options: databases.map(({ type }) => type),
        evidence: Object.fromEntries(databases.map(({ type, evidence }) => [type, evidence])),
    };
}

/** Returns the datasource block of a Prisma schema, or an empty text. */
export function findPrismaDatasource(content: string): string {
    const schema = content.replace(/\/\/.*$/gm, '');
    const start = schema.search(/^[ \t]*datasource[ \t]+\w+\s*\{/m);
    return start === -1 ? '' : schema.slice(start).split('}', 1)[0];
}

function findPrismaDatabase(
    project: Project,
): { type: ServiceType; file: string; env: string | null } | null {
    for (const [file, content] of project.configs) {
        if (!file.endsWith('.prisma')) continue;
        const datasource = findPrismaDatasource(content);
        const provider = /provider\s*=\s*"(\w+)"/.exec(datasource)?.[1];
        const type = DIALECTS.get(provider ?? '');
        if (!type) continue;

        const env = /\burl\s*=\s*env\("(\w+)"\)/.exec(datasource)?.[1] ?? null;
        return { type, file, env };
    }
    return null;
}

function findDialects(project: Project): Array<{ type: ServiceType; file: string }> {
    return findDialectValues(project).flatMap(({ name, file }) => {
        const type = DIALECTS.get(name);
        return type ? [{ type, file }] : [];
    });
}

/** Lists the database names in the ORM settings, such as "postgres" or "sqlite". */
export function findDialectNames(project: Project): string[] {
    return findDialectValues(project).map(({ name }) => name);
}

function findDialectValues(project: Project): Array<{ name: string; file: string }> {
    const values = project.sources.flatMap((source) =>
        findDialectsInFile(source).map((name) => ({ name, file: source.path })),
    );
    const ormConfig = project.configs.get('ormconfig.json') ?? '';
    const name = /"type"\s*:\s*"(\w+)"/.exec(ormConfig)?.[1];
    return name ? [...values, { name, file: 'ormconfig.json' }] : values;
}

function findDialectsInFile(source: SourceFile): string[] {
    const isConfigFile = DIALECT_FILES.test(source.path);
    const properties = DIALECT_PROPERTIES.filter(
        ({ module }) => isConfigFile || importsModule(source, module),
    ).map(({ property }) => property);
    if (properties.length === 0) return [];

    return source.nodes.flatMap((node) => {
        const isDialect = node.type === 'ObjectProperty' && properties.includes(nameOf(node.key));
        const name = isDialect ? stringValue(node.value) : null;
        return name ? [name] : [];
    });
}

function findLibraryDriver(project: Project): { type: ServiceType; file: string } | null {
    const library = findConnection(project, SQL_LIBRARIES);
    const installed = (['postgres', 'mysql'] as const).filter((type) =>
        DRIVERS[type].some((name) => project.pkg.dependencies?.[name]),
    );
    return library && installed.length === 1 ? { type: installed[0], file: library.path } : null;
}

function findConnection(project: Project, drivers: string[]): SourceFile | undefined {
    const importers = project.sources.filter((source) =>
        drivers.some((driver) => importsModule(source, driver)),
    );
    return importers.find((source) => OPENS_CONNECTION.test(source.content)) ?? importers[0];
}

/** Lists the variables that look like the connection URL of a service. */
export function findUrlNames(type: ServiceType, envReads: EnvRead[]): string[] {
    const names = envReads.map(({ name }) => name).filter((name) => URL_NAMES[type].test(name));
    const common = names.filter((name) => COMMON_URL_NAME.test(name));
    return [...new Set(common.length > 0 ? common : names)];
}

/** Returns true for a file that can hold the connection settings of a service. */
export function canConnect(source: SourceFile, type: ServiceType): boolean {
    const modules = isSql(type) ? [...DRIVERS[type], ...SQL_LIBRARIES] : DRIVERS[type];
    return (
        modules.some((module) => importsModule(source, module)) ||
        (isSql(type) && DIALECT_FILES.test(source.path))
    );
}

// A project that supports several databases does not say which one the user runs.
function findDatabaseChoice(
    project: Project,
    evidence: Map<ServiceType, string>,
    envReads: EnvRead[],
): Question | null {
    const choice = envReads.find(({ name }) => DATABASE_CHOICE.test(name));
    const options: string[] = DATABASE_TYPES.filter(
        (type) =>
            evidence.has(type) || DRIVERS[type].some((name) => project.pkg.dependencies?.[name]),
    );
    if (SQLITE_DRIVERS.some((name) => project.pkg.dependencies?.[name])) options.push('sqlite');
    if (!choice || options.length < 2) return null;
    return {
        field: 'needs',
        message: `${choice.name} selects the database. Which one does the app use?`,
        options,
        evidence: Object.fromEntries(
            options.map((type) => [type, evidence.get(type as ServiceType) ?? 'package.json']),
        ),
    };
}

// A driver that no file imports can be a leftover, or be loaded by an ORM.
function findUnusedDrivers(
    project: Project,
    evidence: Map<ServiceType, string>,
    sideOnly: Map<ServiceType, string>,
): Question[] {
    return (Object.keys(DRIVERS) as ServiceType[]).flatMap((type) => {
        const driver = DRIVERS[type].find((name) => project.pkg.dependencies?.[name]);
        const isKnown = evidence.has(type) || sideOnly.has(type);
        if (isKnown || !driver || !hasDependency(project, driver)) return [];
        return [
            {
                field: `needs.${type}`,
                message: `"${driver}" is installed, but no code uses it. Does the app need ${type}?`,
                options: ['yes', 'no'],
                evidence: { yes: 'package.json' },
            },
        ];
    });
}
