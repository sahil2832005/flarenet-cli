import type { CheckResult, ProjectFacts } from '../types/fn-type-scan.js';
import { checkResult } from '../utils/fn-util-check-result.js';
import { findImporter } from '../utils/fn-util-project.js';

const SHUTDOWN_LIBRARIES = [
    '@godaddy/terminus',
    'close-with-grace',
    'fastify-graceful-shutdown',
    'http-graceful-shutdown',
    'lightship',
];
const HANDLES_SIGTERM = /['"`]SIGTERM['"`]|\.enableShutdownHooks\(/;

/** Rule 7: the app finishes open requests and exits on SIGTERM. */
export function checkShutdown({ project, servers, framework }: ProjectFacts): CheckResult {
    const handles =
        project.sources.some((source) => HANDLES_SIGTERM.test(source.content)) ||
        SHUTDOWN_LIBRARIES.some((name) => findImporter(project, name));
    if (handles) return checkResult([], 'App handles SIGTERM');

    return checkResult(
        [
            {
                id: 'missing-sigterm-handler',
                rule: 7,
                severity: 'critical',
                title: 'App does not handle SIGTERM',
                file: servers[0]?.file ?? 'package.json',
                current: 'Open requests are cut off on every deploy',
                required: 'The app stops accepting requests, finishes open ones and exits',
                fix:
                    framework === 'NestJS'
                        ? 'Call app.enableShutdownHooks() before app.listen().'
                        : "Add process.on('SIGTERM', ...). Call server.close(), then close the " +
                          'database connections, then process.exit(0).',
            },
        ],
        '',
    );
}
