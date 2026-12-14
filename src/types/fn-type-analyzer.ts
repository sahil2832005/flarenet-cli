export type IssueSeverity = 'critical' | 'warning';

export interface Issue {
    id: string;
    severity: IssueSeverity;
    title: string;
    file: string;
    line?: number;
    current: string;
    required: string;
    fix: string;
}

export interface PackageJson {
    name?: string;
    main?: string;
    module?: string;
    scripts?: Record<string, string>;
    engines?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
}

export interface CheckResult {
    issues: Issue[];
    passed: string[];
}

export type Analyzer = (projectPath: string, pkg: PackageJson) => Promise<CheckResult>;

export interface AnalyzerResult extends CheckResult {
    projectName: string;
    framework: string;
    entryPoint: string;
}
