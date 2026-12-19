import { pc } from './fn-util-terminal.js';
import { plainText } from './fn-util-text.js';

/** Returns the message of any thrown value. */
export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/** Prints an error and ends the process. */
export function exitWithError(context: string, error: unknown): never {
    console.error(`${pc.red('error')} ${context}: ${plainText(errorMessage(error))}`);
    process.exit(1);
}
