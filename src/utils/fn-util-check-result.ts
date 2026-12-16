import type { CheckResult, Issue } from '../types/fn-type-scan.js';

/** Returns the issues of a check, or the message when there are none. */
export function checkResult(issues: Issue[], passedMessage: string): CheckResult {
    return issues.length > 0 ? { issues, passed: [] } : { issues: [], passed: [passedMessage] };
}

/** Result of a check that does not apply to the project. */
export const NOT_APPLICABLE: CheckResult = { issues: [], passed: [] };
