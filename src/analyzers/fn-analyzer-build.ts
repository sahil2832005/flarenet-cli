import { runsBuildOutput } from '../detectors/fn-detector-commands.js';
import type { CheckResult, Issue, ProjectFacts } from '../types/fn-type-scan.js';
import { checkResult, NOT_APPLICABLE } from '../utils/fn-util-check-result.js';
import { hasDependency } from '../utils/fn-util-project.js';

// Settings of a tool, such as prisma.config.ts, do not make a JavaScript app need a build.
const TYPESCRIPT = /(?<!\.config)\.[mc]?ts$/;

/** Rule 8: the build creates every file that the app starts from. */
export function checkBuild(facts: ProjectFacts): CheckResult {
    const script = checkBuildScript(facts);
    const prisma = findMissingPrisma(facts);
    return { issues: [...script.issues, ...prisma], passed: script.passed };
}

function checkBuildScript({ project, commands }: ProjectFacts): CheckResult {
    const isTypeScript = project.sources.some((source) => TYPESCRIPT.test(source.path));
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

// Without the package, npx downloads the newest Prisma, which can differ from the client.
function findMissingPrisma({ project, commands }: ProjectFacts): Issue[] {
    const usesPrisma = `${commands.build} ${commands.migrate}`.includes('npx prisma');
    if (!usesPrisma || hasDependency(project, 'prisma')) return [];
    return [
        {
            id: 'missing-prisma-cli',
            rule: 8,
            severity: 'critical',
            title: 'The prisma package is missing',
            file: 'package.json',
            current: 'The build runs prisma, but package.json does not list it',
            required: '"prisma" in dependencies',
            fix: 'Add prisma to dependencies, with the same version as @prisma/client.',
        },
    ];
}
