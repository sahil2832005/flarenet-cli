import { parentPort, workerData } from 'node:worker_threads';
import type { Answers } from '../types/fn-type-scan.js';
import { errorMessage } from '../utils/fn-util-error.js';
import { scanProject } from './index.js';

// Runs in its own thread. fn-scanner-limit.ts starts it and reads the message.
const { projectPath, answers } = workerData as { projectPath: string; answers?: Answers };
try {
    parentPort?.postMessage({ result: await scanProject(projectPath, answers) });
} catch (error) {
    parentPort?.postMessage({ error: errorMessage(error) });
}
