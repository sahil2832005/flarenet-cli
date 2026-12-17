import { detectCommands } from '../detectors/fn-detector-commands.js';
import { isGeneratedSecret, isPlatformName } from '../detectors/fn-detector-env.js';
import { findUrlNames } from '../detectors/fn-detector-services.js';
import type {
    Answers,
    FlarenetConfig,
    ProjectFacts,
    Question,
    ServiceType,
} from '../types/fn-type-scan.js';

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const DATABASES: string[] = ['postgres', 'mysql', 'mongodb'];

/** The scan after the answers of the user. */
export interface AnsweredScan {
    facts: ProjectFacts;
    env: FlarenetConfig['env'];
    /** Parts that the answers show FlareNet cannot host. */
    blocked: string[];
    /** The answers that closed a question in this scan. Old answers are left out. */
    answers: Answers;
}

/** Closes the questions that the user answered, and changes the facts to match. */
export function applyAnswers(
    facts: ProjectFacts,
    env: FlarenetConfig['env'],
    answers: Answers,
): AnsweredScan {
    const scan: AnsweredScan = {
        facts: {
            ...facts,
            runtime: { ...facts.runtime },
            commands: { ...facts.commands },
            services: [...facts.services],
            questions: [],
        },
        env: { ...env },
        blocked: [],
        answers: {},
    };

    for (const question of facts.questions) {
        const answer = answers[question.field];
        if (answer !== undefined && applyAnswer(scan, question, answer)) {
            scan.answers[question.field] = answer;
        } else {
            scan.facts.questions.push(question);
        }
    }
    // A service URL is set by FlareNet, so the user does not give it.
    for (const { env: name } of scan.facts.services) {
        if (name) delete scan.env[name];
    }
    // An added database can bring a migrate command.
    const { worker } = scan.facts.commands;
    scan.facts.commands = detectCommands(facts.project, scan.facts.services);
    if (worker) scan.facts.commands.worker = worker;
    return scan;
}

// Returns false when the answer does not fit the question, which leaves the question open.
function applyAnswer(scan: AnsweredScan, question: Question, answer: string | string[]): boolean {
    const [area, name, part] = question.field.split('.');
    if (area === 'env') return applyNames(scan, question, answer);
    if (typeof answer !== 'string' || !question.options.includes(answer)) return false;

    switch (area) {
        case 'runtime':
            scan.facts.runtime.node = answer;
            return true;
        case 'health':
            scan.facts.health = answer;
            return true;
        case 'external':
            if (answer === 'no') scan.blocked.push(name);
            return true;
        case 'processes':
            return applyProcess(scan, name, answer);
        case 'needs':
            return applyService(scan, question, name, part, answer);
        default:
            return false;
    }
}

// Covers names from the .env template and names that the code builds at runtime.
function applyNames(scan: AnsweredScan, question: Question, answer: string | string[]): boolean {
    if (!Array.isArray(answer)) return false;
    const isListed = question.field === 'env';
    const fits = answer.every((name) =>
        isListed ? question.options.includes(name) : ENV_NAME.test(name),
    );
    if (!fits) return false;

    for (const name of answer) {
        if (isPlatformName(name) || scan.env[name]) continue;
        scan.env[name] = { from: isGeneratedSecret(name) ? 'generated' : 'user' };
    }
    return true;
}

function applyProcess(scan: AnsweredScan, name: string, answer: string): boolean {
    const process = scan.facts.project.processes.find((item) => item.name === name);
    if (!process) return false;

    if (answer === 'scheduled job') scan.blocked.push(`Scheduled jobs (${name})`);
    if (answer !== 'worker') return true;
    if (scan.facts.commands.worker) scan.blocked.push(`A second worker (${name})`);
    else scan.facts.commands.worker = process.command;
    return true;
}

function applyService(
    scan: AnsweredScan,
    question: Question,
    name: string | undefined,
    part: string | undefined,
    answer: string,
): boolean {
    const { services } = scan.facts;

    // Which variable holds the URL.
    if (part === 'env') {
        if (!services.some(({ type }) => type === name)) return false;
        scan.facts.services = services.map((service) =>
            service.type === name ? { ...service, env: answer } : service,
        );
        return true;
    }
    if (name === 'sqlite') {
        if (answer === 'no') scan.blocked.push('SQLite');
        return true;
    }
    // Does the app need this service.
    if (name) {
        if (answer === 'yes') addService(scan, name as ServiceType, question.evidence?.yes);
        return true;
    }
    // Which one of several databases.
    if (answer === 'sqlite') {
        scan.blocked.push('SQLite');
        return true;
    }
    scan.facts.services = services.filter(
        ({ type }) => type === answer || !DATABASES.includes(type),
    );
    addService(scan, answer as ServiceType, question.evidence?.[answer]);
    return true;
}

function addService(scan: AnsweredScan, type: ServiceType, evidence = 'package.json'): void {
    if (scan.facts.services.some((service) => service.type === type)) return;
    const env = findUrlNames(type, scan.facts.envReads)[0] ?? null;
    scan.facts.services = [...scan.facts.services, { type, evidence, env }];
}
