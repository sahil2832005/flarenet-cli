import * as p from '@clack/prompts';
import type { Answers, Question } from '../types/fn-type-scan.js';

const NAME_LIST = /^\s*([A-Za-z_][A-Za-z0-9_]*\s*(,\s*[A-Za-z_][A-Za-z0-9_]*\s*)*)?$/;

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
    return p.select({
        message: question.message,
        options: question.options.map((option) => ({ value: option, label: option })),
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
