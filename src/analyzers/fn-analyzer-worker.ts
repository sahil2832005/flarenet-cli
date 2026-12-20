import type { SourceFile } from '../types/fn-type-project.js';
import type { CheckResult, ProjectFacts } from '../types/fn-type-scan.js';
import { lineOf, localNames, nameOf } from '../utils/fn-util-ast.js';
import { NOT_APPLICABLE } from '../utils/fn-util-check-result.js';

/** Rule 11: a note on background jobs in the web server, which one copy of the app can run. */
export function checkWorker({ project }: ProjectFacts): CheckResult {
    for (const source of project.sources) {
        const line = findJobProcessor(source);
        if (line === null) continue;
        return {
            issues: [
                {
                    id: 'worker-in-web-server',
                    rule: 11,
                    severity: 'note',
                    title: 'Background jobs run in the web server',
                    file: source.path,
                    line,
                    current: 'Jobs run in the same process as the web server',
                    required: 'A separate process for the jobs',
                    fix: 'Run the job processors in a separate process.',
                },
            ],
            passed: [],
        };
    }
    return NOT_APPLICABLE;
}

function findJobProcessor(source: SourceFile): number | null {
    const workers = localNames(source, 'bullmq', 'Worker');
    const usesBull = ['bull', 'bee-queue'].some((name) => localNames(source, name).length > 0);
    const usesAgenda = ['agenda', '@hokify/agenda'].some(
        (name) => localNames(source, name).length > 0,
    );
    const decorators = ['@nestjs/bullmq', '@nestjs/bull'].flatMap((name) =>
        localNames(source, name, 'Processor'),
    );

    let line: number | null = null;
    for (const node of source.nodes) {
        if (node.type !== 'NewExpression' && node.type !== 'CallExpression') continue;
        const callee = nameOf(node.callee);
        const isProcessor =
            workers.includes(callee) ||
            decorators.includes(callee) ||
            (usesBull && callee.endsWith('.process')) ||
            (usesAgenda && /\.(define|start)$/.test(callee));
        if (isProcessor) line ??= lineOf(node);
    }
    return line;
}
