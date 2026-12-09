import pc from 'picocolors';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { version } = require('../../package.json') as { version: string };

export function showBanner(): void {
  const v = `v${version}`;
  console.log('');
  console.log(pc.cyan('  ╔════════════════════════════════════╗'));
  console.log(pc.cyan('  ║') + pc.bold(`      FlarNet CLI  ${v.padEnd(18)}`) + pc.cyan('║'));
  console.log(pc.cyan('  ║') + pc.dim('  Normalize your codebase for        ') + pc.cyan('║'));
  console.log(pc.cyan('  ║') + pc.dim('  FlarNet deployment                 ') + pc.cyan('║'));
  console.log(pc.cyan('  ╚════════════════════════════════════╝'));
  console.log('');
}
