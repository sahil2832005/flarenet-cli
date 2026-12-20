import { entryFileExists, runsBuildOutput } from '../detectors/fn-detector-commands.js';
import { usesFastifyCli } from '../detectors/fn-detector-support.js';
import type { CheckResult, Issue, ProjectFacts } from '../types/fn-type-scan.js';
import { importsModule } from '../utils/fn-util-ast.js';
import { checkResult } from '../utils/fn-util-check-result.js';

const TYPESCRIPT_LOADERS = ['ts-node', 'tsx', '@swc-node/register', 'esbuild-register'];

const NODE_FIX =
    'Make the start script run node directly, such as "node dist/index.js". ' +
    'Compile TypeScript in the build script first.';
const FASTIFY_FIX =
    'Add server.js, which creates the Fastify app with the options of the "fastify start" command, ' +
    "registers the app file as a plugin, and listens on process.env.PORT and host '0.0.0.0'. " +
    'Change the start script to "node server.js".';

/** Rule 2: the start command runs plain node on a file that exists. */
export function checkStart(facts: ProjectFacts): CheckResult {
    const { project, commands } = facts;
    const script = project.pkg.scripts?.start;

    if (!commands.start) {
        return checkResult(
            [
                {
                    id: 'start-command',
                    rule: 2,
                    severity: 'critical',
                    title: script ? 'Start script does not run node' : 'No start script',
                    file: 'package.json',
                    current: script ? `"start": "${script}"` : 'No "start" script',
                    required: '"start": "node <file>"',
                    fix: usesFastifyCli(project.pkg) ? FASTIFY_FIX : NODE_FIX,
                },
            ],
            '',
        );
    }

    const issues = [...findMissingFile(facts), ...findLoaders(facts)];
    return checkResult(issues, `Start command: ${commands.start}`);
}

function findMissingFile({ project, commands }: ProjectFacts): Issue[] {
    const { start = '' } = commands;
    if (runsBuildOutput(start) || entryFileExists(project, start)) return [];
    return [
        {
            id: 'missing-start-file',
            rule: 2,
            severity: 'critical',
            title: 'Start file does not exist',
            file: 'package.json',
            current: start,
            required: 'A file in the repository, or one that the build creates in dist/',
            fix: 'Point the start script to the file that starts the server.',
        },
    ];
}

function findLoaders({ project }: ProjectFacts): Issue[] {
    return project.sources.flatMap((source): Issue[] => {
        const loader = TYPESCRIPT_LOADERS.find((name) => importsModule(source, name));
        if (!loader || !source.path.endsWith('js')) return [];

        const lineIndex = source.content.split('\n').findIndex((line) => line.includes(loader));
        return [
            {
                id: `typescript-loader-${source.path}`,
                rule: 2,
                severity: 'critical',
                title: 'TypeScript is compiled when the app starts',
                file: source.path,
                line: lineIndex + 1,
                current: `The file loads ${loader}`,
                required: 'JavaScript that the build script creates',
                fix: 'Add a build script that runs tsc, and start the compiled file in dist/.',
            },
        ];
    });
}
