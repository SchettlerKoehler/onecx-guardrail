import * as path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { Clone } from './clones';
import type { GuardrailConfig } from './types';

export interface GraphInput {
  root: string;
  files: string[];
  config: GuardrailConfig;
}

export interface GraphJob {
  kind: 'cycles' | 'clones';
  input: GraphInput;
}

/** Runs a check of the whole file set in its own thread, next to the metrics on the main thread. */
function inWorker<T>(job: GraphJob): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'graph-worker.js'), { workerData: job });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => reject(new Error(`${job.kind} check stopped with exit code ${code}`)));
  });
}

export function cyclesOf(input: GraphInput): Promise<string[][]> {
  return inWorker({ kind: 'cycles', input });
}

export function clonesOf(input: GraphInput): Promise<Clone[]> {
  return inWorker({ kind: 'clones', input });
}
