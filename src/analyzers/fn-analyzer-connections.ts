import {
    findPrismaDatasource,
    standardUrlName,
    VENDOR_DRIVERS,
} from '../detectors/fn-detector-services.js';
import type { Project } from '../types/fn-type-project.js';
import type { CheckResult, Issue, ProjectFacts, Service } from '../types/fn-type-scan.js';
import { lineOf, nameOf, unwrap } from '../utils/fn-util-ast.js';
import type { Node } from '../utils/fn-util-ast.js';
import { checkResult, NOT_APPLICABLE } from '../utils/fn-util-check-result.js';
import { findImporter } from '../utils/fn-util-project.js';

/** Rule 9: every service connection comes from the standard URL variable. */
export function checkConnections({ project, services }: ProjectFacts): CheckResult {
    if (services.length === 0) return NOT_APPLICABLE;

    const issues = services.flatMap((service): Issue[] => {
        const standard = standardUrlName(service.type, services);
        if (service.env === null) return [missingUrlIssue(service, standard)];
        if (service.env !== standard) return [renameIssue(service, service.env, standard)];
        return findUrlAsHost(project, service.type, standard);
    });
    issues.push(...findDirectUrls(project));
    for (const driver of VENDOR_DRIVERS) {
        const importer = findImporter(project, driver);
        if (importer) issues.push(vendorDriverIssue(driver, importer.path));
    }

    const names = services.map(({ type }) => `${type} (${standardUrlName(type, services)})`);
    return checkResult(issues, `Services: ${names.join(', ')}`);
}

function missingUrlIssue({ type, evidence }: Service, name: string): Issue {
    return {
        id: `connection-url-${type}`,
        rule: 9,
        severity: 'critical',
        title: `The ${type} connection does not use a URL variable`,
        file: evidence,
        current: 'Separate variables, fixed values or a config file',
        required: `process.env.${name}`,
        fix: `Connect with process.env.${name}. Remove the separate host, user and password settings.`,
    };
}

function renameIssue({ type, evidence }: Service, current: string, name: string): Issue {
    const isPrisma = evidence.endsWith('.prisma');
    return {
        id: `connection-name-${type}`,
        rule: 9,
        severity: 'critical',
        title: `The ${type} connection uses ${current} instead of ${name}`,
        file: evidence,
        current: isPrisma ? `env("${current}")` : `process.env.${current}`,
        required: isPrisma ? `env("${name}")` : `process.env.${name}`,
        fix:
            `Rename ${current} to ${name} in the code and in .env.example. ` +
            'FlareNet sets this variable for the service it creates.',
    };
}

// Covers { host: process.env.REDIS_URL }. The name is right, but a host is not a URL.
function findUrlAsHost({ sources }: Project, type: string, name: string): Issue[] {
    for (const source of sources) {
        const host = source.nodes.find(
            (node) =>
                node.type === 'ObjectProperty' &&
                /^(host|hostname)$/.test(nameOf(node.key)) &&
                nameOf(withoutFallback(node.value)).endsWith(`.${name}`),
        );
        if (!host) continue;
        return [
            {
                id: `url-as-host-${type}`,
                rule: 9,
                severity: 'critical',
                title: `The ${type} connection uses ${name} as a host name`,
                file: source.path,
                line: lineOf(host),
                current: `host: process.env.${name}`,
                required: `The whole URL from process.env.${name}`,
                fix:
                    `Pass process.env.${name} to the client as the connection URL. ` +
                    'Remove the separate host, port, user, password and tls settings.',
            },
        ];
    }
    return [];
}

function withoutFallback(value: Node): Node {
    const node = unwrap(value);
    return node.type === 'LogicalExpression' ? withoutFallback(node.left) : node;
}

// Prisma runs the migrations over directUrl when the schema has one.
function findDirectUrls({ configs }: Project): Issue[] {
    return [...configs].flatMap(([file, content]): Issue[] => {
        if (!file.endsWith('.prisma')) return [];
        const name = /\bdirectUrl\s*=\s*env\("(\w+)"\)/.exec(findPrismaDatasource(content))?.[1];
        if (!name || name === 'DATABASE_URL') return [];
        return [
            {
                id: 'prisma-direct-url',
                rule: 9,
                severity: 'critical',
                title: `Prisma needs a second database URL, ${name}`,
                file,
                current: `directUrl = env("${name}")`,
                required: 'Only url = env("DATABASE_URL")',
                fix: `Remove directUrl from the datasource, and ${name} from .env.example.`,
            },
        ];
    });
}

function vendorDriverIssue(driver: string, file: string): Issue {
    const standardDriver = driver.includes('redis') ? 'ioredis' : 'pg';
    return {
        id: `vendor-driver-${driver}`,
        rule: 9,
        severity: 'critical',
        title: `"${driver}" only works with one cloud provider`,
        file,
        current: driver,
        required: `A standard driver, such as ${standardDriver}`,
        fix: `Replace ${driver} with ${standardDriver}, and connect with a URL.`,
    };
}
