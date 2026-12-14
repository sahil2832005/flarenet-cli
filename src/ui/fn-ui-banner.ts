import pc from 'picocolors';
import { CLI_VERSION } from '../utils/fn-util-version.js';

/** Prints the CLI name and version. */
export function showBanner(): void {
    console.log(`\n${pc.bold(pc.cyan('FlareNet CLI'))} ${pc.dim(`v${CLI_VERSION}`)}\n`);
}
