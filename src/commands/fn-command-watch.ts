import fs from 'node:fs';
import pc from 'picocolors';
import { runAnalyzers } from '../analyzers/index.js';
import { showResults } from '../ui/fn-ui-results.js';

const DEBOUNCE_MS = 400;
const CLEAR_TERMINAL = '\x1Bc';
const IGNORED_DIRS = ['node_modules', '.git', 'dist', 'build', '.next'];

/** Checks the project again on every file change. Exits when no issues remain. */
export async function watchProject(projectPath: string): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    let running = false;

    const analyze = async () => {
        if (running) return;
        running = true;
        try {
            await analyzeOnce(projectPath);
        } catch {
            // A file can be unreadable while the editor saves it. The next change retries.
        } finally {
            running = false;
        }
    };

    const watcher = fs.watch(projectPath, { recursive: true }, (_event, filename) => {
        if (!filename || isIgnored(filename)) return;
        clearTimeout(timer);
        timer = setTimeout(analyze, DEBOUNCE_MS);
    });

    process.once('SIGTERM', () => {
        watcher.close();
        process.exit(0);
    });

    await analyze();
}

async function analyzeOnce(projectPath: string): Promise<void> {
    process.stdout.write(CLEAR_TERMINAL);
    console.log(`${pc.cyan('Watch mode')} ${pc.dim('(Ctrl+C to exit)')}`);

    const result = await runAnalyzers(projectPath);
    showResults(result);

    if (result.issues.length === 0) {
        process.exit(0);
    }
}

function isIgnored(filename: string): boolean {
    const [topDir] = filename.split(/[/\\]/);
    return IGNORED_DIRS.includes(topDir) || filename.endsWith('.map');
}
