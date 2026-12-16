import { runsBuildOutput } from '../detectors/fn-detector-commands.js';
import type { CheckResult, ProjectFacts } from '../types/fn-type-scan.js';
import { checkResult, NOT_APPLICABLE } from '../utils/fn-util-check-result.js';

/** Rule 8: the build creates every file that the app starts from. */
export function checkBuild({ project, commands }: ProjectFacts): CheckResult {
    const isTypeScript = project.sources.some((source) => /\.[mc]?ts$/.test(source.path));
    const needsBuild = isTypeScript || runsBuildOutput(commands.start ?? '');

    if (!needsBuild) return NOT_APPLICABLE;
    if (commands.build?.includes(' run '))
        return checkResult([], `Build command: ${commands.build}`);
    return checkResult(
        [
            {
                id: 'missing-build-script',
                rule: 8,
                severity: 'critical',
                title: 'No build script',
                file: 'package.json',
                current: 'No "build" script',
                required: '"build": "tsc"',
                fix: 'Add a build script that compiles the code to the folder that start uses.',
            },
        ],
        '',
    );
}
