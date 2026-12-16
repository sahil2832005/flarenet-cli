import type { SourceFile } from '../types/fn-type-project.js';
import type { CheckResult, ProjectFacts } from '../types/fn-type-scan.js';
import { lineOf, localNames, nameOf } from '../utils/fn-util-ast.js';
import { checkResult, NOT_APPLICABLE } from '../utils/fn-util-check-result.js';

/** Rule 11: background jobs run outside the web server. */
export function checkWorker({ project, commands }: ProjectFacts): CheckResult {
    if (commands.worker) return checkResult([], `Worker command: ${commands.worker}`);

    for (const source of project.sources) {
        const line = findJobProcessor(source);
        if (line === null) continue;
        return checkResult(
            [
                {
                    id: 'worker-in-web-server',
                    rule: 11,
                    severity: 'critical',
                    title: 'Background jobs have no worker command',
                    file: source.path,
                    line,
                    current: 'Jobs run in the same process as the web server',
                    required: 'A "worker" script, such as "node dist/worker.js"',
                    fix:
                        'Move the job processors to a separate file that does not start the web ' +
                        'server. Add a "worker" script that runs it.',
                },
            ],
            '',
        );
    }
    return NOT_APPLICABLE;
}

// Covers BullMQ, Bull, Bee-Queue, Agenda and the NestJS wrappers.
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
