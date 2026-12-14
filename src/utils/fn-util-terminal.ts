/** Returns true when the CLI can ask the user questions. */
export function isInteractive(): boolean {
    return Boolean(process.stdout.isTTY && process.stdin.isTTY);
}
