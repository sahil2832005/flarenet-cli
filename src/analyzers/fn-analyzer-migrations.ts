import { findPrismaMigrations, findTableGaps } from '../detectors/fn-detector-prisma.js';
import { findPrismaDatasource, isSql } from '../detectors/fn-detector-services.js';
import type { Project } from '../types/fn-type-project.js';
import type { CheckResult, Issue, ProjectFacts } from '../types/fn-type-scan.js';
import { importsModule, lineOf, nameOf, propertiesOf } from '../utils/fn-util-ast.js';
import { checkResult, NOT_APPLICABLE } from '../utils/fn-util-check-result.js';
import { isUtf16 } from '../utils/fn-util-encoding.js';

const ORM_MODULES = ['typeorm', '@nestjs/typeorm', 'sequelize', 'sequelize-typescript'];
const MAX_IN_TITLE = 3;
// Longer lists cost the user a part of their plan and do not help Claude Code.
const MAX_IN_TEXT = 100;
const CHANGES_TABLES = /db push|migrat(e|ion)/;

/** Rule 10: a separate command creates the tables. The start command does not. */
export function checkMigrations(facts: ProjectFacts): CheckResult {
    const { services, commands, project } = facts;
    const database = services.find(({ type }) => isSql(type));
    if (!database) return NOT_APPLICABLE;

    const issues = findTableSync(facts);
    const start = project.pkg.scripts?.start ?? '';
    if (CHANGES_TABLES.test(start)) {
        issues.push({
            id: 'migration-in-start',
            rule: 10,
            severity: 'critical',
            title: 'Start script changes the database tables',
            file: 'package.json',
            current: `"start": "${start}"`,
            required: 'A separate "migrate" script',
            fix: 'Move the migration from the start script to a "migrate" script.',
        });
    }
    if (!commands.migrate) {
        issues.push({
            id: 'missing-migrate-command',
            rule: 10,
            severity: 'critical',
            title: 'No command creates the database tables',
            file: database.evidence,
            current: 'No migrations were found',
            required: 'Migration files, and a "migrate" script that applies them',
            fix: 'Create migrations with the tool of your ORM. Add a "migrate" script that runs them.',
        });
    }
    issues.push(...findPrismaGaps(project));
    return checkResult(issues, `Migrate command: ${commands.migrate}`);
}

function findPrismaGaps(project: Project): Issue[] {
    const migrations = findPrismaMigrations(project);
    const schema = [...project.configs].find(
        ([file, content]) => file.endsWith('.prisma') && findPrismaDatasource(content),
    )?.[0];
    if (!schema || migrations.length === 0) return [];

    const unreadable = findUnreadable(project, migrations);
    if (unreadable.length > 0) return unreadable;

    const { missing, changedTooEarly } = findTableGaps(project);
    if (changedTooEarly.length > 0) {
        const models = [...new Set([...changedTooEarly, ...missing])];
        return [
            {
                id: 'prisma-migration-order',
                rule: 10,
                severity: 'critical',
                title: `The migrations change ${listOf(changedTooEarly)} before the table exists`,
                file: migrations[0],
                current: `On a new database, the first migration fails. Models: ${listOf(models, MAX_IN_TEXT)}`,
                required: 'A first migration that creates the tables',
                fix:
                    'Add a migration folder that sorts before the first one, such as ' +
                    '00000000000000_baseline. It creates these tables as they were before the ' +
                    'other migrations change them. Do not change the migrations that exist.',
            },
        ];
    }
    if (missing.length === 0) return [];
    return [
        {
            id: 'prisma-missing-tables',
            rule: 10,
            severity: 'critical',
            title: `No migration creates the table of ${listOf(missing)}`,
            file: schema,
            current: `Models without a table: ${listOf(missing, MAX_IN_TEXT)}`,
            required: 'A migration that creates the table of every model',
            fix:
                'Add a migration folder after the last one, with the SQL for these tables. ' +
                'Do not change the migrations that exist.',
        },
    ];
}

function findUnreadable({ configs }: Project, migrations: string[]): Issue[] {
    const withNull = migrations.filter((file) => configs.get(file)?.includes('\0'));
    const utf16 = withNull.filter((file) => isUtf16(configs.get(file) ?? ''));
    const issues: Issue[] = [];
    if (utf16.length > 0) {
        issues.push({
            id: 'migration-encoding',
            rule: 10,
            severity: 'critical',
            title: 'Prisma cannot read a migration, because the file is UTF-16',
            file: utf16[0],
            files: utf16,
            current: 'A file in UTF-16, as PowerShell writes it with ">"',
            required: 'The same SQL in UTF-8',
            fix: 'Save the file in UTF-8, with the same content. normalize can do this.',
        });
    }
    for (const file of withNull.filter((name) => !utf16.includes(name))) {
        issues.push({
            id: `migration-null-${file}`,
            rule: 10,
            severity: 'critical',
            title: 'A migration contains a null character',
            file,
            current: 'A character with the code 0, which SQL does not allow',
            required: 'Plain SQL in UTF-8',
            fix: 'Open the file in your editor, remove the null character and save it as UTF-8.',
        });
    }
    return issues;
}

function listOf(models: string[], max = MAX_IN_TITLE): string {
    const more = models.length - max;
    return models.slice(0, max).join(', ') + (more > 0 ? ` and ${more} more` : '');
}

function findTableSync({ project }: ProjectFacts): Issue[] {
    const issues: Issue[] = [];
    for (const source of project.sources) {
        if (!ORM_MODULES.some((name) => importsModule(source, name))) continue;

        for (const node of source.nodes) {
            const options = propertiesOf(node);
            const synchronize = options.get('synchronize');
            // Entities have their own "synchronize" option, without a "type".
            const isTypeOrm =
                options.has('type') && synchronize?.type === 'BooleanLiteral' && synchronize.value;
            const isSequelize =
                node.type === 'CallExpression' && /sequelize\.sync$/i.test(nameOf(node.callee));
            if (!isTypeOrm && !isSequelize) continue;

            issues.push({
                id: `table-sync-${source.path}-${lineOf(node)}`,
                rule: 10,
                severity: 'critical',
                title: 'App changes the database tables when it starts',
                file: source.path,
                line: lineOf(synchronize ?? node),
                current: isTypeOrm ? 'synchronize: true' : 'sequelize.sync()',
                required: 'Migrations that run before the app starts',
                fix: 'Turn off the sync. Create migrations for the current tables.',
            });
        }
    }
    return issues;
}
