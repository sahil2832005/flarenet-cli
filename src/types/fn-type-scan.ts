import type { Project, UnreadableFile } from './fn-type-project.js';

export type PackageManager = 'npm' | 'yarn' | 'pnpm';
export type ServiceType = 'postgres' | 'mysql' | 'mongodb' | 'redis';

/** "critical" blocks hosting. "scaling" limits the app to one copy. */
export type IssueSeverity = 'critical' | 'scaling';

export interface Issue {
    id: string;
    /** Number of the rule in the FlareNet standard. */
    rule: number;
    severity: IssueSeverity;
    title: string;
    file: string;
    line?: number;
    /** Other files that the fix changes, such as every file with such an import. */
    files?: string[];
    current: string;
    required: string;
    fix: string;
}

export interface CheckResult {
    issues: Issue[];
    passed: string[];
}

/** One place where the code reads an environment variable. */
export interface EnvRead {
    name: string;
    file: string;
    line: number;
    /** True when the app has a default or works without the value. */
    optional: boolean;
    /** True for a validation schema, which decides better than a single read. */
    declared: boolean;
    /** Default value, when it is a plain string. */
    fallback?: string;
}

/** A place where the code reads variables by a name that it builds at runtime. */
export interface DynamicEnvRead {
    file: string;
    line: number;
}

export interface Service {
    type: ServiceType;
    evidence: string;
    /** Variable that holds the connection URL. Null when the code has none. */
    env: string | null;
}

export interface Commands {
    build?: string;
    start?: string;
    migrate?: string;
    worker?: string;
}

/** Something the code does not answer. The user has to decide. */
export interface Question {
    field: string;
    message: string;
    options: string[];
    /** File that shows a service, by the option that adds the service. */
    evidence?: Record<string, string>;
}

/** Answers of the user, by question field. Lists hold variable names. */
export type Answers = Record<string, string | string[]>;

/** An answer that the AI review found wrong, with the answer that the code shows. */
export interface ReviewNote {
    field: string;
    suggestion: string | string[];
    reason: string;
}

export interface Detection<T> {
    value: T;
    questions: Question[];
}

export interface Runtime {
    node: string;
    packageManager: PackageManager | null;
}

/** A call that starts a web server. */
export interface ServerListen {
    file: string;
    line: number;
    port: string;
    isFixedPort: boolean;
    host: string | null;
    hasHost: boolean;
    /** Last name of the host expression, such as HOST for process.env.HOST. */
    hostName: string;
}

export interface ProjectFacts {
    project: Project;
    framework: string;
    envReads: EnvRead[];
    runtime: Runtime;
    commands: Commands;
    health: string | null;
    services: Service[];
    servers: ServerListen[];
    questions: Question[];
}

export type Analyzer = (facts: ProjectFacts) => CheckResult;

/** The content of flarenet.json. */
export interface FlarenetConfig {
    version: 1;
    runtime: { node: string; packageManager: PackageManager };
    commands: Commands;
    health: string;
    needs: Partial<Record<ServiceType, { env: string; evidence: string }>>;
    env: Record<string, { from: 'generated' | 'user'; optional?: true }>;
    /** Answers that decided parts of this file, so that a new scan gives the same result. */
    answers?: Answers;
}

export interface ScanResult extends CheckResult {
    projectName: string;
    framework: string;
    /** What flarenet.json contains once the issues are fixed. */
    config: FlarenetConfig;
    /** Names of the environment variables that the code reads. */
    variables: string[];
    questions: Question[];
    /** Parts of the project that FlareNet cannot host yet. */
    unsupported: string[];
    /** Files of the app with a syntax error. The rest of the result may be wrong. */
    unreadable: UnreadableFile[];
}
