import * as fs from 'node:fs';
import * as path from 'node:path';
import { BaselineBefore, BeforeSource, HardBefore, HeadBefore, RenameAwareBefore } from './before';
import { buildBaseline, DEFAULT_BASELINE, readBaseline, writeBaseline } from './baseline';
import { analyzeFile, CheckContext, structuralViolations, suppressionViolations } from './checks';
import { cycleKey } from './cycles';
import { loadConfig } from './config';
import { CallbackContracts } from './contracts';
import { functionRefs } from './function-refs';
import { directoryReader } from './modules';
import { isInspectable, isLanguageFile } from './files';
import { hasHead, listAllFiles, listRenames, listStagedFiles, repoRoot } from './git';
import { clonesOf, cyclesOf } from './graph';
import { GuardrailConfig, RunOptions, RunResult, UsageError } from './types';

interface Workspace {
  root: string;
  config: GuardrailConfig;
  all: string[];
  contracts: CallbackContracts;
}

function openWorkspace(options: RunOptions): Workspace {
  const root = options.root ? path.resolve(options.root) : repoRoot(process.cwd());
  const config = loadConfig({ root, configPath: options.config });
  const files = [...new Set(listAllFiles(root).filter((file) => isLanguageFile(file) && fs.existsSync(path.join(root, file))))].sort();
  const all = files.filter((file) => isInspectable(file, config));
  return { root, config, all, contracts: new CallbackContracts(root, files) };
}

function baselinePath(options: RunOptions, root: string): string {
  return options.baseline ? path.resolve(options.baseline) : path.join(root, DEFAULT_BASELINE);
}

function chooseBefore(options: RunOptions, workspace: Workspace): BeforeSource {
  if (options.strict) return new HardBefore();
  const file = baselinePath(options, workspace.root);
  if (fs.existsSync(file)) return new BaselineBefore(readBaseline(file));
  if (options.baseline) throw new UsageError(`baseline file not found: ${file}`);
  return hasHead(workspace.root) ? new HeadBefore(workspace) : new HardBefore();
}

/** An invalid tsconfig.json is an error, also when no contract needs its project. */
function validateConfigs({ root, contracts, inspected }: Pick<CheckContext, 'root' | 'contracts' | 'inspected'>): void {
  const read = directoryReader(root);
  const hasFunctions = inspected.some((file) => functionRefs([file], read, () => true).length > 0);
  contracts.validateConfigs(hasFunctions ? undefined : inspected);
}

async function initBaseline(options: RunOptions, workspace: Workspace): Promise<RunResult> {
  const { root, config, all } = workspace;
  validateConfigs({ ...workspace, inspected: all });
  workspace.contracts.resolve(functionRefs(all, directoryReader(root), () => true));
  const metrics = all.flatMap((file) => analyzeFile({ ...workspace, contractScope: 'all' }, file));
  const cycles = (await cyclesOf({ root, files: all, config })).map(cycleKey);
  const clones = (await clonesOf({ root, files: all, config })).map((clone) => clone.key);
  const target = baselinePath(options, root);
  writeBaseline(target, buildBaseline({ metrics, cycles, clones }));
  return { violations: [], filesChecked: all.length, message: `Baseline written to ${target}` };
}

async function check(ctx: CheckContext): Promise<RunResult> {
  validateConfigs(ctx);
  if (ctx.before.isIdentical()) return { violations: [], filesChecked: ctx.inspected.length };
  const violations = [...(await structuralViolations(ctx)), ...suppressionViolations(ctx)];
  return { violations, filesChecked: ctx.inspected.length };
}

export async function runGuardrail(options: RunOptions): Promise<RunResult> {
  const workspace = openWorkspace(options);
  if (options.initBaseline) return initBaseline(options, workspace);
  const staged = listStagedFiles(workspace.root).filter((file) => isInspectable(file, workspace.config));
  const inspected = options.staged ? staged : workspace.all;
  const before = new RenameAwareBefore(
    chooseBefore(options, workspace),
    options.strict || !hasHead(workspace.root) ? new Map() : listRenames(workspace.root, { staged: Boolean(options.staged) }),
  );
  try {
    return await check({ ...workspace, strict: options.strict, staged: options.staged, inspected, before });
  } finally {
    before.close();
  }
}
