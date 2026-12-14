import type { CheckResult, PackageJson } from '../types/fn-type-analyzer.js';
import { failed, passed } from '../utils/fn-util-check-result.js';

// Container 2 has no dev tools, so a start script that uses one crashes.
const DEV_RUNNERS = ['nodemon', 'ts-node', 'tsx', 'ts-node-dev', 'ts-node-esm'];

/** Checks that the start script exists and does not use a dev tool. */
export async function checkStartScript(
    _projectPath: string,
    pkg: PackageJson,
): Promise<CheckResult> {
    const start = pkg.scripts?.start?.trim();
    const main = pkg.main ?? 'index.js';

    if (!start) {
        return failed({
            id: 'missing-start-script',
            severity: 'critical',
            title: 'Missing start script',
            file: 'package.json',
            current: 'No "start" script in scripts field',
            required: `"start": "node ${main}"`,
            fix: `Add to package.json scripts: "start": "node ${main}"`,
        });
    }

    const runner = DEV_RUNNERS.find(
        (name) => start.startsWith(name) || start.includes(` ${name} `),
    );
    if (!runner) return passed(`Start script: "${start}"`);

    const replaceRunner =
        'FlareNet Container 2 runs npm start with no dev tools installed. ' +
        `Replace "${runner}" with "node". `;
    const issue = {
        id: 'dev-tool-in-start-script',
        severity: 'critical',
        title: `Dev tool in start script: "${runner}"`,
        file: 'package.json',
        current: `"start": "${start}"`,
    } as const;

    if (runner === 'nodemon') {
        return failed({ ...issue, required: `"start": "node ${main}"`, fix: replaceRunner });
    }

    const compiledMain = main.replace(/\.ts$/, '.js');
    return failed({
        ...issue,
        required: `"start": "node dist/${compiledMain}"  (build first with tsc)`,
        fix:
            replaceRunner +
            'Compile TypeScript first with tsc and point start at the dist/ output.',
    });
}
