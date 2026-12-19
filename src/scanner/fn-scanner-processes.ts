import type { AppProcess, PackageJson, ProcessRole } from '../types/fn-type-project.js';
import { nodeEntryFile, parseScript } from '../utils/fn-util-command.js';

const START_SCRIPTS = /^(start|serve|prod)(:(prod|production|web|server|api))?$/;
const WORKER_NAMES = /(worker|queue|consumer|processor|jobs?)$/i;

// Scripts that help development or run once, so they are not part of the running app.
const NOT_A_PROCESS =
    /^(pre|post)|dev|debug|watch|test|lint|format|prettier|build|compile|clean|seed|migrat|docs?\b|generate|codegen|typecheck|types|prepare|setup|install|bench|e2e|coverage|storybook|release|version|deploy|docker|prisma|typeorm|knex|sequelize|drizzle|db:|swagger|openapi|analy[sz]e|report|check|verify|validate|fix|reset|backup|restore|import|export|create|admin|cli|tool|script|local|inspect|copy|assets|template|smoke|repair|shots?\b|screenshot|data\b|populate|scaffold/i;

const PROCFILE_LINE = /^([\w-]+):[ \t]*(\S.*)$/gm;
const PM2_APP = /\bscript\s*:\s*['"`]([^'"`]+)['"`]/g;
const DOCKER_COMMAND = /^[ \t]*(?:CMD|ENTRYPOINT)[ \t]+(\S.*)$/gim;

/** Finds every process the app runs in production, and the files each one starts. */
export function findProcesses(pkg: PackageJson, configs: Map<string, string>): AppProcess[] {
    const scripts = pkg.scripts ?? {};
    const processes = [
        ...fromScripts(scripts),
        ...fromProcfile(configs.get('Procfile') ?? '', scripts),
        ...fromPm2(configs),
        ...fromDockerfile(configs.get('Dockerfile') ?? '', scripts),
    ];
    return processes.filter((process) => process.files.length > 0 || process.role === 'release');
}

function fromScripts(scripts: Record<string, string>): AppProcess[] {
    return Object.entries(scripts)
        .filter(([name]) => START_SCRIPTS.test(name) || !NOT_A_PROCESS.test(name))
        .map(([name, script]) => ({
            name,
            command: script,
            source: 'package.json',
            role: roleOf(name),
            files: filesOf(script, scripts),
        }));
}

// Lines such as "web: node index.js" and "worker: node worker.js".
function fromProcfile(content: string, scripts: Record<string, string>): AppProcess[] {
    return [...content.matchAll(PROCFILE_LINE)].map(([, name, command]) => ({
        name,
        command: command.trim(),
        source: 'Procfile',
        role: name === 'release' ? 'release' : roleOf(name),
        files: filesOf(command, scripts),
    }));
}

function fromPm2(configs: Map<string, string>): AppProcess[] {
    const file = [...configs.keys()].find((name) => /^ecosystem\.config\.[cm]?js(on)?$/.test(name));
    const content = file ? (configs.get(file) ?? '') : '';
    const json = content.replace(/"script"\s*:/g, 'script:');

    return [...json.matchAll(PM2_APP)].map(([, script], index) => ({
        name: `pm2 app ${index + 1}`,
        command: `node ${script}`,
        source: 'PM2',
        role: index === 0 ? 'web' : 'other',
        files: [script.replace(/^\.\//, '')],
    }));
}

// Covers CMD ["node", "dist/main.js"], CMD node dist/main.js and CMD ["npm", "start"].
function fromDockerfile(content: string, scripts: Record<string, string>): AppProcess[] {
    const matches = [...content.matchAll(DOCKER_COMMAND)];
    const last = matches.at(-1)?.[1].trim();
    if (!last) return [];

    let command = last;
    try {
        const parts = JSON.parse(last) as unknown;
        if (Array.isArray(parts)) command = parts.join(' ');
    } catch {
        // The shell form is already a command line.
    }
    return [
        {
            name: 'Dockerfile',
            command,
            source: 'Dockerfile',
            role: 'web',
            files: filesOf(command, scripts),
        },
    ];
}

function roleOf(name: string): ProcessRole {
    if (START_SCRIPTS.test(name) || name === 'web') return 'web';
    return WORKER_NAMES.test(name) ? 'worker' : 'other';
}

// The files a command runs, including preloaded files such as node -r ./tracing.js app.js.
function filesOf(command: string, scripts: Record<string, string>): string[] {
    const files = parseScript(command, scripts).flatMap((step) => {
        const preloaded = step.args.filter((arg, index) =>
            ['-r', '--require', '--import'].includes(step.args[index - 1] ?? ''),
        );
        const entry = nodeEntryFile(step);
        return [...preloaded, ...(entry ? [entry] : [])];
    });
    return [...new Set(files.map((file) => file.replace(/^\.\/|["']/g, '')))];
}
