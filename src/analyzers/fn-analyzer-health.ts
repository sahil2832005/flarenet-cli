import { DEFAULT_HEALTH_PATH } from '../detectors/fn-detector-health.js';
import type { CheckResult, ProjectFacts } from '../types/fn-type-scan.js';
import { checkResult } from '../utils/fn-util-check-result.js';

/** Rule 4: the app has a health route. */
export function checkHealth({ health, servers }: ProjectFacts): CheckResult {
    if (health) return checkResult([], `Health route: ${health}`);
    return checkResult(
        [
            {
                id: 'missing-health-route',
                rule: 4,
                severity: 'critical',
                title: 'No health route',
                file: servers[0]?.file ?? 'package.json',
                current: 'No route such as /health, /healthz, /ping or /status',
                required: `GET ${DEFAULT_HEALTH_PATH} returns 200 without a login`,
                fix: `Add GET ${DEFAULT_HEALTH_PATH} before any auth middleware. Return { status: 'ok' }.`,
            },
        ],
        '',
    );
}
