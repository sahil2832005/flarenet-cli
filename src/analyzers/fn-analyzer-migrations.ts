import type { CheckResult, Issue, ProjectFacts } from '../types/fn-type-scan.js';
import { importsModule, lineOf, nameOf, propertiesOf } from '../utils/fn-util-ast.js';
import { checkResult, NOT_APPLICABLE } from '../utils/fn-util-check-result.js';

const ORM_MODULES = ['typeorm', '@nestjs/typeorm', 'sequelize', 'sequelize-typescript'];
const CHANGES_TABLES = /db push|migrat(e|ion)/;

/** Rule 10: a separate command creates the tables. The start command does not. */
export function checkMigrations(facts: ProjectFacts): CheckResult {
    const { services, commands, project } = facts;
    const database = services.find(({ type }) => type === 'postgres' || type === 'mysql');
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
    return checkResult(issues, `Migrate command: ${commands.migrate}`);
}

// Covers synchronize: true in TypeORM and sequelize.sync().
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
