import pc from 'picocolors';
import type { AnalyzerResult, IssueSeverity } from '../types.js';

const SEVERITY_ICON: Record<IssueSeverity, string> = {
  critical: pc.red('✗'),
  warning:  pc.yellow('△'),
  info:     pc.blue('○'),
};

const SEVERITY_LABEL: Record<IssueSeverity, string> = {
  critical: pc.red('critical'),
  warning:  pc.yellow('warning'),
  info:     pc.blue('info'),
};

export function showResults(result: AnalyzerResult): void {
  const { issues, passed, projectName, framework } = result;

  console.log('');
  console.log(
    pc.dim('  Project  ') + pc.bold(projectName) +
    pc.dim('  ·  ') + pc.cyan(framework)
  );
  console.log('');

  // Passed checks
  for (const p of passed) {
    console.log(`  ${pc.green('✓')}  ${pc.dim(p)}`);
  }

  // Issues
  for (const issue of issues) {
    const icon  = SEVERITY_ICON[issue.severity];
    const loc   = issue.line ? pc.dim(` — ${issue.file}:${issue.line}`) : pc.dim(` — ${issue.file}`);
    console.log(`  ${icon}  ${issue.title}${loc}`);
  }

  console.log('');

  const critical = issues.filter(i => i.severity === 'critical').length;
  const warnings  = issues.filter(i => i.severity === 'warning').length;
  const info      = issues.filter(i => i.severity === 'info').length;

  const parts: string[] = [];
  if (critical > 0) parts.push(pc.red(`${critical} critical`));
  if (warnings  > 0) parts.push(pc.yellow(`${warnings} warning${warnings > 1 ? 's' : ''}`));
  if (info      > 0) parts.push(pc.blue(`${info} info`));
  if (parts.length === 0) parts.push(pc.green('all checks passed'));

  console.log('  ' + pc.dim('─'.repeat(38)));
  console.log('  ' + parts.join(pc.dim('  ·  ')));
  console.log('');
}
