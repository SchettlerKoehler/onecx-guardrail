import * as ts from 'typescript';

/**
 * Parsed files that consecutive programs share, mostly declarations of dependencies. Compiler options
 * that change the parse result start over, so that at most one set of files is kept in memory.
 */
export class SharedFiles {
  private registry = ts.createDocumentRegistry();
  private key: string | undefined;
  private readonly snapshots = new Map<string, ts.IScriptSnapshot>();

  private select(options: ts.CompilerOptions): void {
    const key = this.registry.getKeyForCompilationSettings(options);
    if (key !== this.key) this.registry = ts.createDocumentRegistry();
    this.key = key;
  }

  private snapshot(host: ts.CompilerHost, name: string): ts.IScriptSnapshot | undefined {
    const known = this.snapshots.get(name);
    if (known) return known;
    const text = host.readFile(name);
    if (text === undefined) return undefined;
    const snapshot = ts.ScriptSnapshot.fromString(text);
    this.snapshots.set(name, snapshot);
    return snapshot;
  }

  /** Makes the host take its source files from here. */
  attach(host: ts.CompilerHost, options: ts.CompilerOptions): ts.CompilerHost {
    this.select(options);
    const { registry } = this;
    host.getSourceFile = (name, target) => {
      const snapshot = this.snapshot(host, name);
      return snapshot && registry.acquireDocument(name, options, snapshot, '', undefined, target);
    };
    return host;
  }
}
