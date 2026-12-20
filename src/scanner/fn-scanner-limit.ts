import { Worker } from 'node:worker_threads';
import type { Answers, ScanResult } from '../types/fn-type-scan.js';

// A project with 20,000 source files takes about 25 seconds.
const MAX_SCAN_MS = 120_000;
// The build puts this file next to the start file of the CLI.
const WORKER_FILE = new URL('./scan-worker.mjs', import.meta.url);

/**
 * Scans a project in its own thread. A file that is made to keep the scan busy, or to fill the
 * memory, then ends with a clear error and cannot freeze the CLI.
 */
export async function scanWithLimit(projectPath: string, answers?: Answers): Promise<ScanResult> {
    const worker = new Worker(WORKER_FILE, { workerData: { projectPath, answers } });
    let timer: NodeJS.Timeout | undefined;
    try {
        return await new Promise<ScanResult>((resolve, reject) => {
            const minutes = MAX_SCAN_MS / 60_000;
            const reason = `It took longer than ${minutes} minutes. Look for very large code files.`;
            timer = setTimeout(() => reject(new Error(reason)), MAX_SCAN_MS);
            worker.once('message', ({ result, error }: { result?: ScanResult; error?: string }) => {
                if (result) resolve(result);
                else reject(new Error(error));
            });
            worker.once('error', reject);
            worker.once('exit', () => reject(new Error('The scan ended without a result.')));
        });
    } finally {
        clearTimeout(timer);
        await worker.terminate();
    }
}
