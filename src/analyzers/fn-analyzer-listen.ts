import type {
    CheckResult,
    EnvRead,
    Issue,
    ProjectFacts,
    ServerListen,
} from '../types/fn-type-scan.js';
import { checkResult, NOT_APPLICABLE } from '../utils/fn-util-check-result.js';

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1'];
const DEFAULT_PORT = '3000';

/** Rule 3: the server listens on PORT and accepts outside connections. */
export function checkListen({ servers, envReads, framework }: ProjectFacts): CheckResult {
    if (servers.length === 0) return NOT_APPLICABLE;

    const readsPort = envReads.some(({ name }) => name === 'PORT');
    const main = servers.find((server) => !server.isFixedPort) ?? servers[0];
    const issues: Issue[] = [];

    if (main.isFixedPort || !readsPort) issues.push(portIssue(main));
    if (main.host && LOCAL_HOSTS.includes(main.host)) {
        issues.push(hostIssue(main, `Listens on "${main.host}"`));
    } else if (framework === 'Fastify' && !main.hasHost) {
        issues.push(hostIssue(main, 'Fastify listens on localhost by default'));
    } else if (framework === 'Fastify' && needsHostVariable(main, envReads)) {
        const current = `Fastify listens on localhost when ${main.hostName} is not set`;
        issues.push(hostIssue(main, current));
    }
    return checkResult(issues, 'Server listens on PORT');
}

function needsHostVariable({ file, hostName }: ServerListen, envReads: EnvRead[]): boolean {
    const reads = envReads.filter(({ name }) => name === hostName);
    // A schema in another file can give the variable a default.
    return reads.some((read) => read.file === file) && reads.every(({ optional }) => !optional);
}

function portIssue({ file, line, port, isFixedPort }: ServerListen): Issue {
    const fallback = isFixedPort ? port.replace(/\D/g, '') : DEFAULT_PORT;
    return {
        id: `port-${file}`,
        rule: 3,
        severity: 'critical',
        title: 'Server does not listen on PORT',
        file,
        line,
        current: `listen(${port})`,
        required: `listen(process.env.PORT || ${fallback})`,
        fix: `Read the port from the environment: process.env.PORT || ${fallback}`,
    };
}

function hostIssue({ file, line }: ServerListen, current: string): Issue {
    return {
        id: `local-host-${file}`,
        rule: 3,
        severity: 'critical',
        title: 'Server only accepts local connections',
        file,
        line,
        current,
        required: 'Host 0.0.0.0',
        fix: "Set the host to '0.0.0.0', also as the default of a host variable.",
    };
}
