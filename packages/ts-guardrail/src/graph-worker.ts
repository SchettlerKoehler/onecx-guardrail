import './compile-cache';
import { parentPort, workerData } from 'node:worker_threads';
import { findClones } from './clones';
import { findCycles } from './cycles';
import type { GraphJob } from './graph';

async function run({ kind, input }: GraphJob): Promise<void> {
  parentPort?.postMessage(kind === 'cycles' ? await findCycles(input) : await findClones(input));
}

void run(workerData as GraphJob);
