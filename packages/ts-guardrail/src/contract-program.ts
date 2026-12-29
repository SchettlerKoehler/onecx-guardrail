import * as path from 'node:path';
import * as ts from 'typescript';
import { cachedSystem, FileSystem } from './cached-system';
import { programKey } from './program-key';
import { SharedFiles } from './shared-files';

/** What a program is made of; projects with the same key can share one. */
export interface Settings {
  key: string;
  options: ts.CompilerOptions;
  names: string[];
}

/** The installed dependencies of a run, which the working tree and HEAD have in common. */
export class Dependencies {
  readonly system = cachedSystem();
  readonly sharedFiles = new SharedFiles();
  readonly sources: ReadonlySet<string>;

  /** `files` are the sources of the working tree, relative to the root. */
  constructor(readonly root: string, files: string[]) {
    this.sources = new Set(files);
  }
}

export class ContractProgram {
  private readonly known = new Map<string | undefined, Settings>();

  constructor(private readonly root: string, private readonly files: string[], private readonly dependencies: Dependencies) {}

  /** HEAD has no installed dependencies, it uses those of the working tree. */
  private remap(fileName: string): string {
    const relative = path.relative(this.root, fileName);
    const parts = relative.split(path.sep);
    return this.root !== this.dependencies.root && parts[0] !== '..' && parts.includes('node_modules')
      ? path.join(this.dependencies.root, relative) : fileName;
  }

  /**
   * Links in node_modules lead to workspace packages. Their sources are those below this root, spelled
   * like its other files. A source that HEAD does not have stays missing there; anything else that only
   * the working tree has, such as generated declarations, is shared like an installed dependency.
   */
  private realpath(fileName: string): string {
    const { root, system, sources } = this.dependencies;
    const real = system.realpath(this.remap(fileName));
    const relative = path.relative(system.realpath(root), real);
    const parts = relative.split(path.sep);
    if (parts[0] === '..' || parts.includes('node_modules')) return real;
    const own = path.join(this.root, relative);
    return system.fileExists(own) || sources.has(parts.join('/')) ? own : real;
  }

  private configHost(): FileSystem {
    const { system } = this.dependencies;
    return {
      ...system,
      readFile: (name) => system.readFile(this.remap(name)),
      fileExists: (name) => system.fileExists(this.remap(name)),
      directoryExists: (name) => system.directoryExists(this.remap(name)),
      realpath: (name) => this.realpath(name),
    };
  }

  /** Compiler options and root files of a project; throws when its tsconfig.json is invalid. */
  settings(config: string | undefined): Settings {
    const settings = this.known.get(config) ?? this.readSettings(config);
    this.known.set(config, settings);
    return settings;
  }

  private readSettings(config: string | undefined): Settings {
    const { names, options } = this.readConfig(config);
    const own = new Set(this.files.map((name) => path.join(this.root, name)));
    const others = names.filter((name) => !own.has(name)).sort();
    return { names, options, key: `${programKey(config, options, this.configHost())}${others.join('|')}` };
  }

  private readConfig(config: string | undefined): Omit<Settings, 'key'> {
    const names = this.files.map((name) => path.join(this.root, name));
    if (!config) return { names, options: { target: ts.ScriptTarget.Latest, moduleResolution: ts.ModuleResolutionKind.Node10 } };
    const host = this.configHost();
    const read = ts.readConfigFile(config, host.readFile);
    if (read.error) throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, '\n'));
    const parsed = ts.parseJsonConfigFileContent(read.config, host, path.dirname(config), undefined, config);
    const error = parsed.errors.find((diagnostic) => diagnostic.code !== 18002 && diagnostic.code !== 18003);
    if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
    return { names: [...new Set([...parsed.fileNames, ...names])], options: parsed.options };
  }

  private compilerHost(options: ts.CompilerOptions): ts.CompilerHost {
    const { system } = this.dependencies;
    const host = ts.createCompilerHost(options);
    const readFile = host.readFile.bind(host);
    host.readFile = (name) => readFile(this.remap(name));
    host.fileExists = (name) => system.fileExists(this.remap(name));
    host.directoryExists = (name) => system.directoryExists(this.remap(name));
    host.realpath = (name) => this.realpath(name);
    host.getDirectories = system.getDirectories;
    return host;
  }

  create({ names, options }: Settings): ts.Program {
    return ts.createProgram(names, options, this.dependencies.sharedFiles.attach(this.compilerHost(options), options));
  }
}
