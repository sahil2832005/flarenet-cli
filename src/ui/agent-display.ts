import pc from 'picocolors';
import type { AgentStep } from '../agent/providers/types.js';

// Single-char compact terminal icons shown in the live agent progress display
const TOOL_ICONS: Record<string, string> = {
  read_file: 'r',
  write_file: 'w',
  list_files: 'l',
  run_command: '$',
};

export function displayAgentHeader(providerName: string, issueCount: number): void {
  console.log('');
  console.log(
    `  ${pc.bold(pc.cyan('◆ FlarNet Agent'))}  ${pc.dim('·')}  ${pc.white(providerName)}  ${pc.dim('·')}  ${pc.yellow(`${issueCount} issue${issueCount !== 1 ? 's' : ''}`)}`
  );
  console.log('');
}

export function displayStep(step: AgentStep): void {
  switch (step.type) {
    case 'tool_call': {
      const icon = TOOL_ICONS[step.toolName ?? ''] ?? '?';
      const name = pc.cyan(step.toolName ?? 'tool');
      const preview = formatArgPreview(step.content);
      console.log(`  ${pc.dim(`[${icon}]`)} ${name}  ${pc.dim(preview)}`);
      break;
    }
    case 'tool_result': {
      const icon = step.success ? pc.green('✓') : pc.red('✗');
      const preview = step.content.split('\n')[0].slice(0, 80);
      console.log(`      ${icon}  ${pc.dim(preview)}`);
      break;
    }
    case 'message': {
      const lines = step.content.trim().split('\n').filter(l => l.trim());
      for (const line of lines.slice(0, 2)) {
        if (line.length < 100) {
          console.log(`  ${pc.dim('▸')} ${pc.dim(line)}`);
        }
      }
      break;
    }
  }
}

export function displayAgentDone(): void {
  console.log('');
  console.log(`  ${pc.green('✓')} ${pc.bold('All issues fixed')}  ${pc.dim('— ready to upload to FlarNet')}`);
  console.log('');
}

function formatArgPreview(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const first = Object.values(parsed)[0];
    if (typeof first === 'string') return first.slice(0, 60);
  } catch { /* noop */ }
  return raw.slice(0, 60);
}
