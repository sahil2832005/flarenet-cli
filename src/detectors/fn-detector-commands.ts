import type { Project } from '../types/fn-type-project.js';
import type { Commands, Question, Service } from '../types/fn-type-scan.js';
import {
    type CommandStep,
    formatStep,
    isPlainNode,
    nodeEntryFile,
    parseScript,
} from '../utils/fn-util-command.js';
import { findImporter, hasDependency, hasFile } from '../utils/fn-util-project.js';
import { findPackageManagers } from './fn-detector-runtime.js';
import { isSql } from './fn-detector-services.js';

const BUILD_SCRIPTS = ['build', 'build:prod', 'build:ts', 'compile'];
const START_SCRIPTS = ['start', 'start:prod', 'start:production', 'serve:prod', 'prod'];
const WORKER_SCRIPTS = [
    'worker:prod',
    'start:worker:prod',
    'worker',
    'worker:start',
    'start:worker',
    'workers',
];
const MIGRATE_SCRIPTS = [
    'migrate:prod',
    'migrate:deploy',
    'migrate',
    'migrate:up',
    'migrate:latest',
    'migration:run:prod',
    'migration:run',
    'migrations:run',
    'db:migrate:deploy',
    'db:migrate',
    'prisma:migrate:deploy',
    'prisma:migrate:prod',
    'typeorm:migrate',
    'typeorm:run-migrations',
];

// These create new migrations or change tables without one.
const DEV_MIGRATION =
    /migrate dev|db push|schema:sync|migration:(generate|create)|drizzle-kit push/;
// Covers scripts with another name, such as "db:run": "typeorm migration:run".
const APPLIES_MIGRATIONS =
    /\b(migration:run|prisma migrate deploy|drizzle-kit migrate|migrate:latest|sequelize(-cli)? db:migrate|node-pg-migrate up|knex migrate)\b/;
// Other names would need quotes, or could add a second command.
const PLAIN_NAME = /^[\w@./:][\w@./:-]*$/;
const BUILD_OUTPUT = /^(dist|build|out|lib|\.output)\//;

/** Finds the commands that build, start and migrate the app, and that run its worker. */
export function detectCommands(project: Project, services: Service[]): Commands {
    const start = findNodeScript(project, START_SCRIPTS);
    const worker = findNodeScript(project, WORKER_SCRIPTS) ?? findProcfileNode(project, 'worker');
    const usesSql = services.some(({ type }) => isSql(type));
    const commands: Commands = {
        build: findBuild(project, start),
        start: start && formatStep(start),
        migrate: usesSql ? (findMigrate(project) ?? findRelease(project)) : undefined,
        worker: worker && formatStep(worker),
    };

    return Object.fromEntries(Object.entries(commands).filter(([, command]) => command));
}

/** Returns true when a command needs a file that the build creates. */
export function runsBuildOutput(command: string): boolean {
    const [step] = parseScript(command);
    return BUILD_OUTPUT.test(nodeEntryFile(step) ?? '');
}

/** Returns true when the file that a command runs is part of the repository. */
export function entryFileExists(project: Project, command: string): boolean {
    const [step] = parseScript(command);
    const file = nodeEntryFile(step)?.replace(/\/$/, '');
    if (!file) return false;
    if (file === '.') return entryFileExists(project, `node ${project.pkg.main ?? 'index.js'}`);

    const candidates = [file, `${file}.js`, `${file}.mjs`, `${file}.cjs`, `${file}/index.js`];
    return candidates.some((candidate) => project.files.includes(candidate));
}

function findNodeScript(project: Project, names: string[]): CommandStep | undefined {
    const scripts = project.pkg.scripts ?? {};
    for (const name of names) {
        const step = parseScript(scripts[name] ?? '', scripts).at(-1);
        if (step && isPlainNode(step)) return step;
    }
    return undefined;
}

function findProcfileNode(project: Project, role: string): CommandStep | undefined {
    const process = project.processes.find(
        (item) => item.source === 'Procfile' && item.role === role,
    );
    const step = process && parseScript(process.command, project.pkg.scripts).at(-1);
    return step && isPlainNode(step) ? step : undefined;
}

// Heroku-style "release:" lines usually run the migrations.
function findRelease(project: Project): string | undefined {
    const release = project.processes.find(({ role }) => role === 'release');
    return release && /migrat|db push/.test(release.command) ? release.command : undefined;
}

/** Asks what each process is that is not the web server or the worker. */
export function findProcessQuestions(project: Project, commands: Commands): Question[] {
    const known = [commands.start, commands.worker].filter(Boolean).join(' ');
    return project.processes
        .filter(
            ({ role, files }) => role === 'other' && !files.every((file) => known.includes(file)),
        )
        .map(({ name, command, source }) => ({
            field: `processes.${name}`,
            message: `The ${source} process "${name}" runs "${command}". What is it?`,
            options: ['worker', 'scheduled job', 'one-off task', 'not needed'],
        }));
}

function findBuild(project: Project, start: CommandStep | undefined): string | undefined {
    const scripts = project.pkg.scripts ?? {};
    const name = BUILD_SCRIPTS.find((item) => scripts[item]);
    const startFile = start ? nodeEntryFile(start) : null;
    const startsFromSource = startFile !== null && project.files.includes(startFile);
    const manager = findPackageManagers(project)[0] ?? 'npm';
    const steps: string[] = [];

    const usesPrisma = findImporter(project, '@prisma/client') || hasFile(project, /\.prisma$/);
    if (usesPrisma && !scripts[name ?? '']?.includes('prisma generate'))
        steps.push('npx prisma generate');
    if (name && !startsFromSource) steps.push(`${manager} run ${name}`);

    return steps.join(' && ') || undefined;
}

function findMigrate(project: Project): string | undefined {
    const hasSqlMigrations = hasFile(project, /(^|\/)migrations\/[^/]+\/migration\.sql$/);
    if (hasSqlMigrations && hasFile(project, /\.prisma$/)) return prismaMigrate(project);

    const scripts = project.pkg.scripts ?? {};
    const manager = findPackageManagers(project)[0] ?? 'npm';
    const script = MIGRATE_SCRIPTS.find(
        (name) => scripts[name] && !DEV_MIGRATION.test(scripts[name]),
    );
    const other = Object.keys(scripts).find(
        (name) =>
            PLAIN_NAME.test(name) &&
            !/test|^(pre|post|start|dev)/.test(name) &&
            APPLIES_MIGRATIONS.test(scripts[name]) &&
            !DEV_MIGRATION.test(scripts[name]),
    );
    if (script ?? other) return `${manager} run ${script ?? other}`;

    const hasDrizzleMigrations = hasSqlMigrations || hasFile(project, /\/meta\/_journal\.json$/);
    if (hasDependency(project, 'drizzle-kit') && hasDrizzleMigrations) {
        return 'npx drizzle-kit migrate';
    }
    if (hasDependency(project, 'sequelize-cli') && hasFile(project, /(^|\/)migrations\/.+\.js$/)) {
        return 'npx sequelize-cli db:migrate';
    }
    if (hasDependency(project, 'knex') && hasFile(project, /(^|\/)migrations\/.+\.[jt]s$/)) {
        return 'npx knex migrate:latest';
    }
    if (hasDependency(project, 'node-pg-migrate')) return 'npx node-pg-migrate up';
    return undefined;
}

// Prisma finds the schema by itself in its default folders or through package.json.
function prismaMigrate(project: Project): string | undefined {
    const defaults = ['schema.prisma', 'prisma/schema.prisma'];
    const schema = project.files.find((file) => file.endsWith('schema.prisma'));
    const isKnown =
        !schema ||
        defaults.includes(schema) ||
        Boolean(project.pkg.prisma?.schema) ||
        hasFile(project, /^prisma\.config\.[mc]?[jt]s$/);

    if (isKnown) return 'npx prisma migrate deploy';
    return PLAIN_NAME.test(schema) ? `npx prisma migrate deploy --schema ${schema}` : undefined;
}
