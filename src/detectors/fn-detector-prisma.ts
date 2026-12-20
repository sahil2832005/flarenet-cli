import path from 'node:path';
import type { Project } from '../types/fn-type-project.js';
import { findPrismaDatasource } from './fn-detector-services.js';

const MIGRATION_FILE = /(^|\/)migrations\/[^/]+\/migration\.sql$/;
const MODEL = /^\s*model\s+(\w+)\s*\{/;

// One part of a name, such as "Order", and the schema before it, such as "public"."Order".
const PART = '(?:"[^"\\n]+"|`[^`\\n]+`|\\w+)';
const TABLE = `(?:${PART}\\.)?(${PART})`;
const STATEMENT = new RegExp(
    `\\bCREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${TABLE}` +
        `|\\bDROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?${TABLE}` +
        `|\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?${TABLE}` +
        `(?:\\s+RENAME\\s+TO\\s+${TABLE})?`,
    'gi',
);

interface PrismaModel {
    model: string;
    table: string;
}

interface TableGaps {
    missing: string[];
    /** Changed by a migration that runs before the table exists, so that migration fails. */
    changedTooEarly: string[];
}

/** Lists the migration files of Prisma, in the order that Prisma runs them. */
export function findPrismaMigrations({ files }: Project): string[] {
    return files.filter((file) => MIGRATION_FILE.test(file)).sort();
}

/** Finds the Prisma models whose table the migrations do not create, or create too late. */
export function findTableGaps(project: Project): TableGaps {
    const migrations = findPrismaMigrations(project).map((file) => project.configs.get(file));
    // A file that is too large or not plain text can create any table.
    if (migrations.some((content) => content === undefined || content.includes('\0'))) {
        return { missing: [], changedTooEarly: [] };
    }
    const tables = new Set<string>();
    const early = new Set<string>();
    for (const content of migrations) applyStatements(content ?? '', tables, early);

    const models = findModels(project);
    const modelsOf = (matches: (table: string) => boolean) =>
        models.filter(({ table }) => matches(table)).map(({ model }) => model);
    return {
        missing: modelsOf((table) => !tables.has(table)),
        changedTooEarly: modelsOf((table) => early.has(table)),
    };
}

function applyStatements(content: string, tables: Set<string>, early: Set<string>): void {
    const sql = content.replace(/--.*$/gm, '');
    for (const [, created, dropped, altered, renamed] of sql.matchAll(STATEMENT)) {
        if (created) tables.add(plainName(created));
        if (dropped) tables.delete(plainName(dropped));
        if (!altered) continue;
        if (!tables.has(plainName(altered))) early.add(plainName(altered));
        else if (renamed) tables.delete(plainName(altered));
        if (renamed) tables.add(plainName(renamed));
    }
}

function plainName(name: string): string {
    return name.replace(/["`]/g, '');
}

// The models can be in several files, next to or below the file with the datasource.
function findModels({ configs }: Project): PrismaModel[] {
    const schemas = [...configs].filter(([file]) => file.endsWith('.prisma'));
    const main = schemas.find(([, content]) => findPrismaDatasource(content))?.[0];
    if (!main) return [];

    const folder = path.posix.dirname(main);
    return schemas
        .filter(([file]) => folder === '.' || file.startsWith(`${folder}/`))
        .flatMap(([, content]) => readModels(content));
}

function readModels(content: string): PrismaModel[] {
    const models: PrismaModel[] = [];
    let current: PrismaModel | null = null;
    for (const text of content.split('\n')) {
        const line = text.replace(/\/\/.*$/, '').trim();
        const model = MODEL.exec(line)?.[1];
        if (model) current = { model, table: model };
        if (!current) continue;

        const table = /^@@map\(\s*(?:name:\s*)?"([^"]+)"/.exec(line)?.[1];
        if (table) current.table = table;
        if (line.startsWith('@@ignore')) current = null;
        else if (line.endsWith('}') && !line.includes('"')) {
            models.push(current);
            current = null;
        }
    }
    return models;
}
