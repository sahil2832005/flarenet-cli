import { standardUrlName, VENDOR_DRIVERS } from '../detectors/fn-detector-services.js';
import type { CheckResult, Issue, ProjectFacts, Service } from '../types/fn-type-scan.js';
import { checkResult, NOT_APPLICABLE } from '../utils/fn-util-check-result.js';
import { findImporter } from '../utils/fn-util-project.js';

/** Rule 9: every service connection comes from the standard URL variable. */
export function checkConnections({ project, services }: ProjectFacts): CheckResult {
    if (services.length === 0) return NOT_APPLICABLE;

    const issues = services.flatMap((service): Issue[] => {
        const standard = standardUrlName(service.type, services);
        if (service.env === null) return [missingUrlIssue(service, standard)];
        return service.env === standard ? [] : [renameIssue(service, service.env, standard)];
    });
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

// FlareNet sets the standard name, so the app must read that one.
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
