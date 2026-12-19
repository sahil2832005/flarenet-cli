import * as p from '@clack/prompts';
import { HEALTH_PATH } from '../scanner/fn-scanner-answers.js';
import type { Answers, Question, ReviewNote } from '../types/fn-type-scan.js';

const NAME_LIST = /^\s*([A-Za-z_][A-Za-z0-9_]*\s*(,\s*[A-Za-z_][A-Za-z0-9_]*\s*)*)?$/;
const OTHER_PATH = '\0other';

/** Asks the user each question. Returns null when the user cancels. */
export async function askQuestions(questions: Question[]): Promise<Answers | null> {
    const answers: Answers = {};
    for (const question of questions) {
        const answer = await ask(question);
        if (p.isCancel(answer)) return null;
        answers[question.field] = answer;
    }
    return answers;
}

function ask(question: Question): Promise<string | string[] | symbol> {
    if (question.field === 'env') {
        return p.multiselect({
            message: `${question.message} Pick the ones the app needs.`,
            options: question.options.map((name) => ({ value: name, label: name })),
            required: false,
        });
    }
    if (question.field === 'env.dynamic') return askNames(question);
    if (question.field === 'health') return askPath(question);
    return p.select({
        message: question.message,
        options: question.options.map((option) => ({ value: option, label: option })),
    });
}

// The real path likely has a prefix that the scan did not find, so typing it comes first.
async function askPath(question: Question): Promise<string | symbol> {
    const choice = await p.select({
        message: question.message,
        options: [
            { value: OTHER_PATH, label: 'Type the full path' },
            ...question.options.map((option) => ({
                value: option,
                label: option,
                hint: 'only if the app adds no prefix',
            })),
        ],
    });
    if (p.isCancel(choice) || choice !== OTHER_PATH) return choice;
    return p.text({
        message: 'Full path of the health route',
        placeholder: '/api/v1/health',
        validate: (value) =>
            HEALTH_PATH.test(value ?? '') ? undefined : 'Start with / and use only a path.',
    });
}

// The code builds these names, so the user types them.
async function askNames(question: Question): Promise<string[] | symbol> {
    const answer = await p.text({
        message: `${question.message} (${question.options.join(', ')})`,
        placeholder: 'Names separated by commas. Leave empty for none.',
        defaultValue: '',
        validate: (value) => (NAME_LIST.test(value ?? '') ? undefined : 'Use variable names.'),
    });
    if (p.isCancel(answer)) return answer;
    return answer
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean);
}

/** Shows each answer that the AI found wrong, and lets the user pick. Null when cancelled. */
export async function askAboutNotes(
    notes: ReviewNote[],
    answers: Answers,
): Promise<Answers | null> {
    const decided = { ...answers };
    for (const { field, suggestion, reason } of notes) {
        p.log.warn(`AI review of ${field}: ${reason}`);
        const choice = await p.select({
            message: `Which answer is right for ${field}?`,
            options: [
                { value: 'ai', label: textOf(suggestion), hint: 'suggested by AI' },
                { value: 'user', label: textOf(decided[field]), hint: 'your answer' },
            ],
        });
        if (p.isCancel(choice)) return null;
        if (choice === 'ai') decided[field] = suggestion;
    }
    return decided;
}

function textOf(answer: string | string[]): string {
    if (!Array.isArray(answer)) return answer;
    return answer.join(', ') || '(none)';
}
