import * as path from 'node:path';
import * as ts from 'typescript';
import { ContractIndex, UsageScope } from './contract-index';
import { ContractProgram, Dependencies, Settings } from './contract-program';
import { Contract } from './contract-signatures';
import { FunctionNode } from './functions';
import { functionKey, ProjectUsages } from './project-usages';

/** A function by its position; `file` is relative to the root. */
export interface FunctionRef {
  file: string;
  node: FunctionNode;
}

/** The usages to look at in one program, collected from all requested functions. */
interface ProgramSearch {
  settings: Settings;
  files: Set<string>;
  names: Set<string>;
  functions: Set<string>;
}

function mergeContracts(a: Contract, b: Contract): Contract {
  return {
    required: Math.min(a.required, b.required),
    booleanParameters: new Set([...a.booleanParameters].filter((index) => b.booleanParameters.has(index))),
    unresolved: a.unresolved || b.unresolved,
  };
}

const NO_CONTRACT: Contract = { required: 0, booleanParameters: new Set(), unresolved: false };

/**
 * Contracts of functions passed as callbacks, including usages outside the inspected set. Only the
 * programs that can decide a requested contract are built. A program with its dependencies takes
 * hundreds of megabytes, so only one is alive at a time and nothing kept here may refer to its nodes,
 * types or symbols.
 */
export class CallbackContracts {
  private readonly programs: ContractProgram;
  private readonly contracts = new Map<string, Contract>();
  private readonly requested = new Set<string>();
  private readonly configs = new Map<string, string | undefined>();
  private index: ContractIndex | undefined;

  constructor(private readonly root: string, private readonly files: string[], readonly dependencies = new Dependencies(root)) {
    this.programs = new ContractProgram(root, files, dependencies);
  }

  contract(file: string, node: FunctionNode): Contract {
    this.resolve([{ file, node }]);
    return this.contracts.get(this.keyOf({ file, node })) ?? NO_CONTRACT;
  }

  /** Resolves the contracts of many functions at once, which loads every program at most once. */
  resolve(functions: FunctionRef[]): void {
    const searches = new Map<string, ProgramSearch>();
    for (const ref of functions) {
      const key = this.keyOf(ref);
      if (this.requested.has(key)) continue;
      this.requested.add(key);
      this.index ??= new ContractIndex(this.root, this.files);
      const scope = this.index.scopeOf(ref.file, ref.node);
      if (scope) this.addSearch(searches, scope, key);
    }
    // In the order of the keys, programs with similar options follow each other and share more files.
    for (const key of [...searches.keys()].sort()) this.collect(searches.get(key) as ProgramSearch);
  }

  /** Throws when the tsconfig.json of one of the files is invalid. */
  validateConfigs(files = this.files): void {
    for (const config of new Set(files.map((file) => this.configOf(file)))) this.programs.settings(config);
  }

  private keyOf({ file, node }: FunctionRef): string {
    return functionKey(path.join(this.root, file), node);
  }

  private configOf(file: string): string | undefined {
    const directory = path.dirname(path.join(this.root, file));
    if (!this.configs.has(directory)) this.configs.set(directory, ts.findConfigFile(directory, this.dependencies.system.fileExists));
    return this.configs.get(directory);
  }

  private addSearch(searches: Map<string, ProgramSearch>, scope: UsageScope, key: string): void {
    for (const file of scope.files) {
      const settings = this.programs.settings(this.configOf(file));
      const search = searches.get(settings.key) ?? { settings, files: new Set(), names: new Set(), functions: new Set() };
      searches.set(settings.key, search);
      search.files.add(path.join(this.root, file));
      if (!search.functions.has(key)) for (const name of scope.names) search.names.add(name);
      search.functions.add(key);
    }
  }

  private collect(search: ProgramSearch): void {
    for (const [key, contract] of new ProjectUsages(this.programs.create(search.settings), search).contracts()) {
      const previous = this.contracts.get(key);
      this.contracts.set(key, previous ? mergeContracts(previous, contract) : contract);
    }
  }
}
