import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeSource } from './analyze';
import { BeforeSource } from './before';
import { Clone, cloneTarget } from './clones';
import { CallbackContracts } from './contracts';
import { cycleKey, cycleTarget } from './cycles';
import { exceedsSignature, functionRefs } from './function-refs';
import { clonesOf, cyclesOf } from './graph';
import { directoryReader } from './modules';
import { ratchetMetrics } from './ratchet';
import { ContractScope } from './signature';
import { collectAddedLines, scanLines, wholeFileLines } from './suppressions';
import { GuardrailConfig, Metric, RuleCode, Violation } from './types';
import { dependsOnOtherFiles } from './unchanged';

export interface CheckContext {
  root: string;
  config: GuardrailConfig;
  strict: boolean;
  staged: boolean;
  inspected: string[];
  all: string[];
  before: BeforeSource;
  contracts: CallbackContracts;
}

type AnalyzeContext = Pick<CheckContext, 'root' | 'config' | 'contracts'> & { contractScope: ContractScope };

const SIGNATURE_RULES = new Set<RuleCode>(['TOO_MANY_PARAMETERS', 'BOOLEAN_FLAG_PARAMETER', 'CALLBACK_CONTRACT_UNRESOLVED']);

export function analyzeFile(ctx: AnalyzeContext, file: string): Metric[] {
  const text = fs.readFileSync(path.join(ctx.root, file), 'utf8');
  return analyzeSource({ ...ctx, file, text, readModule: directoryReader(ctx.root) });
}

/** Metrics over their limit, by file. Unchanged files are left out when they cannot be worse than before. */
function exceedingMetrics(ctx: CheckContext): Map<string, Metric[]> {
  const read = directoryReader(ctx.root);
  const files = ctx.inspected.filter((file) => !ctx.before.isUnchanged(file) || dependsOnOtherFiles(file, { config: ctx.config, read }));
  const { maxParameters } = ctx.config.thresholds;
  ctx.contracts.resolve(functionRefs(files, read, (found) => exceedsSignature(found, maxParameters)));
  const exceeding = new Map<string, Metric[]>();
  for (const file of files) {
    const metrics = analyzeFile({ ...ctx, contractScope: 'exceeding' }, file).filter((metric) => metric.value > metric.limit);
    if (metrics.length > 0) exceeding.set(file, metrics);
  }
  return exceeding;
}

function newMetrics(ctx: CheckContext, exceeding: Map<string, Metric[]>): Violation[] {
  const contractSymbols = new Map([...exceeding].map(([file, metrics]) =>
    [file, new Set(metrics.filter(({ rule }) => SIGNATURE_RULES.has(rule)).map(({ symbol }) => symbol))]));
  const before = ctx.before.metricsFor(contractSymbols);
  return [...exceeding].flatMap(([file, metrics]) => ratchetMetrics(metrics, before.get(file) ?? null));
}

async function currentCycles(ctx: CheckContext): Promise<string[][]> {
  const inspected = new Set(ctx.inspected);
  return (await cyclesOf({ root: ctx.root, files: ctx.all, config: ctx.config })).filter((members) =>
    members.some((file) => inspected.has(file)));
}

async function newCycles(ctx: CheckContext, cycles: string[][]): Promise<Violation[]> {
  if (cycles.length === 0) return [];
  const known = await ctx.before.cycleKeys();
  return cycles
    .filter((members) => !known.has(cycleKey(members)))
    .map((members) => ({ rule: 'CIRCULAR_DEPENDENCY', target: cycleTarget(members), before: null, after: 1, limit: 0 }));
}

async function currentClones(ctx: CheckContext): Promise<Clone[]> {
  const inspected = new Set(ctx.inspected);
  return (await clonesOf({ root: ctx.root, files: ctx.all, config: ctx.config })).filter(
    (clone) => inspected.has(clone.a.file) || inspected.has(clone.b.file));
}

async function newClones(ctx: CheckContext, clones: Clone[]): Promise<Violation[]> {
  if (clones.length === 0) return [];
  const known = await ctx.before.cloneKeys();
  return clones
    .filter((clone) => !known.has(clone.key))
    .map((clone) => ({ rule: 'DUPLICATE_CODE', target: cloneTarget(clone), before: null, after: 1, limit: 0 }));
}

/**
 * Metrics, cycles and clones of the inspected files that are worse than before. Cycles and clones run
 * in workers while the metrics block this thread: first for the current state, then for the previous one.
 */
export async function structuralViolations(ctx: CheckContext): Promise<Violation[]> {
  if (ctx.inspected.length === 0) return [];
  const current = Promise.all([currentCycles(ctx), currentClones(ctx)]);
  current.catch(() => undefined); // Handled below, unless the metrics fail first.
  const exceeding = exceedingMetrics(ctx);
  const [cycles, clones] = await current;
  const graphs = Promise.all([newCycles(ctx, cycles), newClones(ctx, clones)]);
  graphs.catch(() => undefined);
  const metrics = newMetrics(ctx, exceeding);
  return [metrics, ...(await graphs)].flat();
}

export function suppressionViolations(ctx: CheckContext): Violation[] {
  const patterns = ctx.config.suppressionPatterns;
  if (ctx.strict) return scanLines(ctx.inspected.flatMap((file) => wholeFileLines(ctx.root, file)), patterns);
  return scanLines(collectAddedLines({ root: ctx.root, staged: ctx.staged, config: ctx.config }), patterns);
}
