import fs from 'node:fs';
import { scanWithLimit } from '../scanner/fn-scanner-limit.js';
import { showBanner } from '../ui/fn-ui-banner.js';
import { showResults } from '../ui/fn-ui-results.js';
import { pc } from '../utils/fn-util-terminal.js';

const DEBOUNCE_MS = 400;
const CLEAR_TERMINAL = '\x1Bc';
const IGNORED_DIRS = ['node_modules', '.git', 'dist', 'build', '.next'];

/** Scans the project on every file change, until the user stops it. */
export async function watchProject(projectPath: string): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    let running = false;

    const scan = async () => {
        if (running) return;
        running = true;
        try {
            const result = await scanWithLimit(projectPath);
            process.stdout.write(CLEAR_TERMINAL);
            showBanner('scan');
            showResults(result);
            console.log(`\n${pc.dim('Watching for changes. Press Ctrl+C to stop.')}`);
        } catch {
            // A file can be unreadable while the editor saves it. The next change retries.
        } finally {
            running = false;
        }
    };

    fs.watch(projectPath, { recursive: true }, (_event, filename) => {
        if (!filename || isIgnored(filename)) return;
        clearTimeout(timer);
        timer = setTimeout(scan, DEBOUNCE_MS);
    });
    await scan();
}

function isIgnored(filename: string): boolean {
    const [topDir] = filename.split(/[/\\]/);
    return IGNORED_DIRS.includes(topDir) || filename.endsWith('.map');
}
