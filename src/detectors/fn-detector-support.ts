import path from 'node:path';
import type { PackageJson, Project } from '../types/fn-type-project.js';
import type { ProjectFacts, Question, Service, ServiceType } from '../types/fn-type-scan.js';
import { nameOf, unwrap } from '../utils/fn-util-ast.js';
import { findImporter, hasDependency, hasFile } from '../utils/fn-util-project.js';
import { findCloudDatabases } from './fn-detector-cloud.js';
import { findPackageManagers } from './fn-detector-runtime.js';
import {
    findDialectNames,
    findPrismaDatasource,
    SERVICE_NAMES,
    SQLITE_DRIVERS,
} from './fn-detector-services.js';

const FRAMEWORKS: Array<[module: string, name: string]> = [
    ['@nestjs/core', 'NestJS'],
    ['fastify', 'Fastify'],
    ['express', 'Express'],
    ['koa', 'Koa'],
    ['hono', 'Hono'],
    ['@hapi/hapi', 'Hapi'],
    ['restify', 'Restify'],
];
const FRONTEND_FRAMEWORKS: Array<[module: string, name: string]> = [
    ['next', 'Next.js'],
    ['nuxt', 'Nuxt'],
    ['@remix-run/node', 'Remix'],
];

// The Starter plan runs the web server, one of these databases, and Redis.
const DATABASES: ServiceType[] = ['postgres', 'mongodb'];
const UNSUPPORTED_MODULES: Array<[name: string, modules: string[]]> = [
    ['SQLite', SQLITE_DRIVERS],
    ['Microsoft SQL Server', ['mssql', 'tedious']],
    ['Oracle Database', ['oracledb']],
    ['ClickHouse', ['@clickhouse/client', 'clickhouse']],
    ['Cassandra', ['cassandra-driver']],
    ['Neo4j', ['neo4j-driver']],
    ['Kafka', ['kafkajs', 'node-rdkafka', '@confluentinc/kafka-javascript']],
    ['RabbitMQ', ['amqplib', 'amqp-connection-manager']],
    ['Elasticsearch', ['@elastic/elasticsearch', '@opensearch-project/opensearch']],
];

const EXTERNAL_MODULES: Array<[name: string, modules: string[]]> = [
    ['Memcached', ['memcached', 'memjs']],
    ['Amazon SQS', ['@aws-sdk/client-sqs', 'sqs-consumer', 'sqs-producer']],
    ['Amazon DynamoDB', ['@aws-sdk/client-dynamodb', '@aws-sdk/lib-dynamodb', 'dynamoose']],
    ['NATS', ['nats']],
    ['Google Pub/Sub', ['@google-cloud/pubsub']],
    ['CouchDB', ['nano', 'pouchdb']],
    ['InfluxDB', ['@influxdata/influxdb-client', 'influx']],
    ['Meilisearch', ['meilisearch']],
    ['Typesense', ['typesense']],
    ['Algolia', ['algoliasearch']],
    ['Pinecone', ['@pinecone-database/pinecone']],
    ['Qdrant', ['@qdrant/js-client-rest']],
    ['Weaviate', ['weaviate-client', 'weaviate-ts-client']],
    ['Supabase', ['@supabase/supabase-js']],
    ['Firebase', ['firebase-admin', 'firebase']],
];

/** Asks about services that FlareNet does not host but the user may run elsewhere. */
export function findExternalServices(project: Project): Question[] {
    const databases = findCloudDatabases(project);
    return EXTERNAL_MODULES.filter(
        ([name, modules]) =>
            !databases.includes(name) && modules.some((module) => findImporter(project, module)),
    ).map(([name]) => ({
        field: `external.${name}`,
        message: `The app uses ${name}, which FlareNet does not host. Will you connect your own?`,
        options: ['yes', 'no'],
    }));
}

/** Returns true when the start script runs "fastify start", which creates the server. */
export function usesFastifyCli({ scripts }: PackageJson): boolean {
    return /\bfastify start\b/.test(scripts?.start ?? '');
}

/** Returns the name of the web framework, or "Node.js" when there is none. */
export function detectFramework(project: Project): string {
    const frameworks = [...FRONTEND_FRAMEWORKS, ...FRAMEWORKS];
    // npm also installs peers, so an app can import a framework that package.json does not list.
    const match = frameworks.find(
        ([module]) => hasDependency(project, module) || findImporter(project, module),
    );
    return match ? match[1] : 'Node.js';
}

/** Lists the parts of a project that FlareNet cannot host yet. */
export function findUnsupported(facts: ProjectFacts): string[] {
    const { project, commands, services, servers, questions } = facts;
    const unsupported = UNSUPPORTED_MODULES.filter(([, modules]) =>
        modules.some((module) => findImporter(project, module)),
    ).map(([name]) => name);

    unsupported.push(...findUnsupportedDatabases(project, services));
    unsupported.push(...findCloudDatabases(project).map((name) => `${name} as the database`));
    if (commands.worker) unsupported.push(`A separate worker (${commands.worker})`);
    if (findDialectNames(project).some((name) => name.includes('sqlite'))) {
        unsupported.push('SQLite');
    }
    if (hasFile(project, /^bun\.lockb?$/) && findPackageManagers(project).length === 0) {
        unsupported.push('Bun');
    }
    for (const provider of findPrismaProviders(project)) {
        if (provider === 'sqlite') unsupported.push('SQLite');
        if (provider === 'sqlserver') unsupported.push('Microsoft SQL Server');
        if (provider === 'cockroachdb') unsupported.push('CockroachDB');
    }

    const frontend = FRONTEND_FRAMEWORKS.find(([module]) => hasDependency(project, module));
    if (frontend) unsupported.push(`${frontend[1]} apps`);
    if (isMonorepo(project)) unsupported.push('Repositories with several packages');
    const outside = findOutsidePackages(project);
    if (outside.length > 0) {
        unsupported.push(`Packages from outside the repository (${outside.join(', ')})`);
    }
    const startsServer =
        servers.length > 0 || hasFile(project, /^bin\/www$/) || usesFastifyCli(project.pkg);
    // A server file with a syntax error is not proof that there is no server.
    const canTell = project.unreadable.length === 0;
    if (!frontend && !startsServer && canTell) unsupported.push('Projects without a web server');

    // SQLite does not block the app when the user can use another database.
    const canChoose = questions.some(({ field }) => /^needs(\.sqlite)?$/.test(field));
    return [...new Set(unsupported)].filter((name) => name !== 'SQLite' || !canChoose);
}

function findUnsupportedDatabases(project: Project, services: Service[]): string[] {
    const found: string[] = [];
    if (services.some(({ type }) => type === 'mysql')) found.push(SERVICE_NAMES.mysql);

    const databases = services.filter(({ type }) => DATABASES.includes(type));
    if (databases.length > 1) {
        const names = databases.map(({ type }) => SERVICE_NAMES[type]).join(' and ');
        found.push(`More than one database (${names})`);
    }
    const usesMongo = services.some(({ type }) => type === 'mongodb');
    if (usesMongo && usesAtlasSearch(project)) found.push('MongoDB Atlas search');
    return found;
}

// A text search has a "$search" too, but with a text: { $text: { $search: 'shoes' } }.
function usesAtlasSearch(project: Project): boolean {
    return project.sources.some(({ nodes }) =>
        nodes.some((node) => {
            if (node.type !== 'ObjectProperty') return false;
            const name = nameOf(node.key);
            if (name === '$vectorSearch' || name === '$searchMeta') return true;
            return name === '$search' && unwrap(node.value).type === 'ObjectExpression';
        }),
    );
}

function findPrismaProviders(project: Project): string[] {
    return [...project.configs]
        .filter(([file]) => file.endsWith('.prisma'))
        .map(([, content]) => findPrismaDatasource(content))
        .flatMap((datasource) => /provider\s*=\s*"(\w+)"/.exec(datasource)?.[1] ?? []);
}

// Covers "my-lib": "link:../my-lib". Only this repository is on the server.
function findOutsidePackages({ pkg }: Project): string[] {
    return Object.entries({ ...pkg.dependencies, ...pkg.devDependencies }).flatMap(
        ([name, version]) => {
            const target = /^(?:link|file|portal):(.+)$/.exec(version)?.[1];
            if (!target) return [];
            const isOutside =
                path.isAbsolute(target) || path.posix.normalize(target).startsWith('..');
            return isOutside ? [name] : [];
        },
    );
}

function isMonorepo(project: Project): boolean {
    const pnpmWorkspace = project.configs.get('pnpm-workspace.yaml') ?? '';
    const nestConfig = project.configs.get('nest-cli.json') ?? '';
    return (
        Boolean(project.pkg.workspaces) ||
        /^packages:[ \t]*(?:\r?\n[ \t]*)+-[ \t]*['"]?[^.'"\s]/m.test(pnpmWorkspace) ||
        /"monorepo"\s*:\s*true/.test(nestConfig)
    );
}
