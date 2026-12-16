// Scans public repositories at fixed commits and compares the result with answers.json.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { scanProject } from '../dist/index.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
// Outside this project, so that test and lint tools never run the downloaded code.
const CACHE_DIR = path.resolve(ROOT, '..', 'flarenet-benchmark', 'repos');
const PARTS = ['services', 'blocked', 'start', 'health'];
const RESULTS = ['right', 'asked', 'missed', 'wrong'];
// Variables: "kind" is required or optional swapped, "extra" is a name the answer does not list.
const ENV_RESULTS = ['right', 'asked', 'kind', 'extra', 'missed', 'wrong'];

const answersFile = path.join(import.meta.dirname, 'answers.json');
const answers = JSON.parse(fs.readFileSync(answersFile, 'utf8'));
const filter = process.argv[2] ?? '';
const scores = Object.fromEntries(PARTS.map((part) => [part, countersFor(RESULTS)]));
const envScores = countersFor(ENV_RESULTS);
let crashes = 0;

for (const answer of answers.filter(({ repo }) => repo.includes(filter))) {
    let scan;
    try {
        scan = await scanProject(download(answer));
    } catch (error) {
        crashes++;
        console.log(`${answer.repo}\n  crash: ${error.message}`);
        continue;
    }

    const problems = [];
    for (const [part, result, detail] of compare(answer, scan)) {
        scores[part][result]++;
        if (result !== 'right') problems.push(`  ${part} ${result}: ${detail}`);
    }
    if (answer.env) {
        for (const [result, name] of compareEnv(answer.env, scan.config.env)) {
            envScores[result]++;
            if (result !== 'right') problems.push(`  env ${result}: ${name}`);
        }
    }
    if (problems.length > 0) console.log([answer.repo, ...problems].join('\n'));
}

console.log();
console.table(scores);
console.table({ env: envScores });
if (crashes > 0) console.log(`${crashes} crashed`);
const failed = crashes + scores.services.wrong + envScores.missed + envScores.wrong;
process.exitCode = failed > 0 ? 1 : 0;

function compare(answer, { config, questions, issues, unsupported }) {
    const asks = (field) => questions.some((question) => question.field.startsWith(field));
    const health = issues.some(({ rule }) => rule === 4) ? null : config.health;
    const checks = {
        services: (expected) =>
            compareLists('services', expected, Object.keys(config.needs), asks('needs')),
        blocked: (expected) => compareLists('blocked', expected, withoutMongo(unsupported), false),
        start: (expected) => compareValues('start', expected, config.commands.start ?? null, false),
        health: (expected) => compareValues('health', expected, health, asks('health')),
    };
    // "unknown" means that the right answer is not clear from the code.
    return PARTS.filter((part) => answer[part] !== 'unknown').map((part) =>
        checks[part](answer[part]),
    );
}

function compareLists(part, expected, found, asked) {
    if (expected === 'ask') return [part, asked ? 'right' : 'wrong', `found ${found}, must ask`];
    const extra = found.filter((item) => !expected.includes(item));
    const missing = expected.filter((item) => !found.includes(item));
    const detail = `expected [${expected}], found [${found}]`;
    if (extra.length > 0) return [part, 'wrong', detail];
    if (missing.length > 0) return [part, asked ? 'asked' : 'missed', detail];
    return [part, 'right', detail];
}

function compareValues(part, expected, found, asked) {
    const detail = `expected ${expected}, found ${found}`;
    if (asked) return [part, 'asked', detail];
    if (expected === found) return [part, 'right', detail];
    return [part, found === null ? 'missed' : 'wrong', detail];
}

// Missing a needed variable, or generating a value the user must give, fails the run.
// Asking the user for a value that could be generated is only "asked".
function compareEnv(expected, found) {
    const kindOf = (name) =>
        ['required', 'optional', 'generated'].find((kind) => expected[kind].includes(name));
    const foundKind = (name) => {
        const entry = found[name];
        if (!entry) return null;
        if (entry.from === 'generated') return 'generated';
        return entry.optional ? 'optional' : 'required';
    };
    const results = [];
    for (const name of [...expected.required, ...expected.optional, ...expected.generated]) {
        const want = kindOf(name);
        const got = foundKind(name);
        if (got === want) results.push(['right', name]);
        else if (got === null) results.push([want === 'optional' ? 'kind' : 'missed', name]);
        else if (got === 'generated') results.push(['wrong', `${name} is generated`]);
        else if (want === 'generated') results.push(['asked', name]);
        else results.push(['kind', `${name} is ${got}`]);
    }
    const ignored = expected.ignore ?? [];
    for (const name of Object.keys(found)) {
        if (!kindOf(name) && !ignored.includes(name)) results.push(['extra', name]);
    }
    return results;
}

// MongoDB is in the services, so it does not count twice.
function withoutMongo(unsupported) {
    return unsupported.filter((name) => name !== 'MongoDB');
}

function countersFor(names) {
    return Object.fromEntries(names.map((name) => [name, 0]));
}

function download({ repo, commit }) {
    const target = path.join(CACHE_DIR, repo.replace('/', '__'));
    if (fs.existsSync(path.join(target, 'package.json'))) return target;

    fs.mkdirSync(target, { recursive: true });
    const git = (...args) => execFileSync('git', args, { cwd: target, stdio: 'ignore' });
    git('init', '-q');
    git('fetch', '-q', '--depth=1', `https://github.com/${repo}.git`, commit);
    git('-c', 'core.hooksPath=/dev/null', '-c', 'core.symlinks=false', 'checkout', '-q', commit);
    return target;
}
