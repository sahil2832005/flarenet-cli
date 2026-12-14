import type { CheckResult, Issue } from '../types/fn-type-analyzer.js';

/** Builds the result of a check that found no issues. */
export function passed(message: string): CheckResult {
    return { issues: [], passed: [message] };
}

/** Builds the result of a check that found issues. */
export function failed(...issues: Issue[]): CheckResult {
    return { issues, passed: [] };
}
