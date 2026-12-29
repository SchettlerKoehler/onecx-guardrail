import * as path from 'node:path';
import * as ts from 'typescript';
import { ContractIndex, UsageScope } from './contract-index';
import { ContractProgram, Dependencies, Settings } from './contract-program';
import { Contract } from './contract-signatures';
import { isLanguageFile } from './files';
import { FunctionNode } from './functions';
import { functionKey, ProjectUsages } from './project-usages';
import { Modules } from './value-names';

/** A function by its position; `file` is relative to the root. */
export interface FunctionRef {
  file: string;
  node: FunctionNode;
}

/** The usages to look at in one program, collected from all requested functions. */
interface ProgramSearch {
  settings: Settings;
  /** By tsconfig.json: a contract is resolved from the usages of one project, then merged. */
  files: Map<string | undefined, Set<string>>;
  /** Undefined when any name can lead to a requested function. */
  names: Set<string> | undefined;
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

  constructor(private readonly root: string, private readonly files: string[], readonly dependencies = new Dependencies(root, files)) {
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
      const scope = this.scopeOf(ref);
      if (scope) this.addSearch(searches, scope, key);
    }
    // In the order of the keys, programs with similar options follow each other and share more files.
    for (const key of [...searches.keys()].sort()) this.collect(searches.get(key) as ProgramSearch);
  }

  /** Throws when a tsconfig.json is invalid. */
  validateConfigs(): void {
    for (const file of this.files) this.programs.settings(this.configOf(file));
  }

  private keyOf({ file, node }: FunctionRef): string {
    return functionKey(path.join(this.root, file), node);
  }

  private configOf(file: string): string | undefined {
    const directory = path.dirname(path.join(this.root, file));
    if (!this.configs.has(directory)) this.configs.set(directory, ts.findConfigFile(directory, this.dependencies.system.fileExists));
    return this.configs.get(directory);
  }

  /** Sources of the projects that git does not list, such as generated code or files outside of the root. */
  private otherSources(configs: Set<string | undefined>): string[] {
    const known = new Set(this.files);
    const listed = [...configs].flatMap((config) => this.programs.settings(config).names.map((name) => ({ config, file: path.relative(this.root, name) })));
    return [...new Set(listed.filter(({ config, file }) => !known.has(file) && isLanguageFile(file) && this.configOf(file) === config).map(({ file }) => file))];
  }

  private createIndex(): ContractIndex {
    const configs = new Set(this.files.map((file) => this.configOf(file)));
    const files = [...this.files, ...this.otherSources(configs)];
    // With suffixes, the same path can be one of several files.
    const hasSuffixes = [...configs].some((config) => this.programs.settings(config).options.moduleSuffixes);
    return new ContractIndex(this.root, files, new Modules(hasSuffixes ? [] : files));
  }

  private scopeOf({ file, node }: FunctionRef): UsageScope | undefined {
    this.index ??= this.createIndex();
    return this.index.scopeOf(file, node);
  }

  private searchFor(searches: Map<string, ProgramSearch>, settings: Settings): ProgramSearch {
    const known = searches.get(settings.key);
    if (known) return known;
    const search: ProgramSearch = { settings, files: new Map(), names: new Set(), functions: new Set() };
    searches.set(settings.key, search);
    return search;
  }

  private addSearch(searches: Map<string, ProgramSearch>, scope: UsageScope, key: string): void {
    for (const config of new Set([...scope.files].map((file) => this.configOf(file)))) {
      const search = this.searchFor(searches, this.programs.settings(config));
      const files = search.files.get(config) ?? new Set();
      search.files.set(config, files);
      for (const file of scope.files) if (this.configOf(file) === config) files.add(path.join(this.root, file));
      if (!scope.names) search.names = undefined;
      for (const name of scope.names ?? []) search.names?.add(name);
      search.functions.add(key);
    }
  }

  private collect({ settings, files, names, functions }: ProgramSearch): void {
    const program = this.programs.create(settings);
    for (const own of files.values()) {
      for (const [key, contract] of new ProjectUsages(program, { files: own, names, functions }).contracts()) {
        const previous = this.contracts.get(key);
        this.contracts.set(key, previous ? mergeContracts(previous, contract) : contract);
      }
    }
  }
}
