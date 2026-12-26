import type { Command, Help } from 'commander';
import { NO_COLOR_FLAG, pc, terminalWidth } from '../utils/fn-util-terminal.js';
import { CLI_GUIDE, CLI_VERSION } from '../utils/fn-util-version.js';
import { wrap } from './fn-ui-layout.js';

type Row = [term: string, description: string];
type Section = [title: string, lines: string[]];

const INDENT = '  ';
const MIN_TERM_WIDTH = 15;
const GROUPS = [
    { title: 'MAIN COMMANDS', names: ['scan', 'verify', 'normalize', 'undo'] },
    { title: 'CLAUDE CODE', names: ['connect', 'setup'] },
];
const EXAMPLES: Record<string, string[]> = {
    flarenet: ['flarenet scan', 'flarenet normalize ../my-api', 'flarenet undo'],
    scan: ['flarenet scan', 'flarenet scan ../my-api --watch', 'flarenet scan --json > scan.json'],
    verify: ['flarenet verify', 'flarenet verify ../my-api --json'],
    normalize: ['flarenet normalize', 'flarenet normalize ../my-api --yes'],
    undo: ['flarenet undo', 'flarenet undo ../my-api'],
};

/** Returns the help of the CLI, or of one command. */
export function formatHelp(command: Command, helper: Help): string {
    const isRoot = !command.parent;
    const usage = isRoot ? 'flarenet <command> [options]' : helper.commandUsage(command);
    const guide = `Read the guide at ${CLI_GUIDE}`;
    const options = helper
        .visibleOptions(command)
        .map((option): Row => [option.flags, helper.optionDescription(option)]);
    const parameters = helper
        .visibleArguments(command)
        .map((item): Row => [`[${item.name()}]`, helper.argumentDescription(item)]);

    const sections: Section[] = [
        ['USAGE', [usage]],
        ...(isRoot ? commandSections(command) : []),
        ['ARGUMENTS', toLines(parameters)],
        ['OPTIONS', toLines([...options, [NO_COLOR_FLAG, 'Print without colors']])],
        ['EXAMPLES', EXAMPLES[command.name()] ?? []],
        ['LEARN MORE', isRoot ? ['Run flarenet <command> --help for its options', guide] : [guide]],
    ];
    const body = sections
        .filter(([, lines]) => lines.length > 0)
        .map(([title, lines]) =>
            [pc.bold(title), ...lines.map((line) => INDENT + line)].join('\n'),
        );
    const name = isRoot ? `${pc.bold('FlareNet CLI')} ${pc.dim(`v${CLI_VERSION}`)}\n` : '';
    return `\n${name}${command.description()}\n\n${body.join('\n\n')}\n\n`;
}

function commandSections(program: Command): Section[] {
    return GROUPS.map(({ title, names }) => {
        const commands = program.commands.filter((command) => names.includes(command.name()));
        return [title, toLines(commands.map((item) => [item.name(), item.description()]))];
    });
}

function toLines(rows: Row[]): string[] {
    const width = Math.max(MIN_TERM_WIDTH, ...rows.map(([term]) => term.length + 2));
    return rows.flatMap(([term, description]) => {
        const [first, ...rest] = wrap(description, terminalWidth() - INDENT.length - width);
        return [
            pc.cyan(term.padEnd(width)) + first,
            ...rest.map((line) => ' '.repeat(width) + line),
        ];
    });
}
