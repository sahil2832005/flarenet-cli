export type IssueSeverity = 'critical' | 'warning' | 'info';

export interface Issue {
  id: string;
  severity: IssueSeverity;
  title: string;
  file: string;
  line?: number;
  current?: string;
  required?: string;
  fix: string;
}

export interface AnalyzerResult {
  issues: Issue[];
  passed: string[];
  projectName: string;
  projectPath: string;
  framework: string;
  entryPoint: string;
}
