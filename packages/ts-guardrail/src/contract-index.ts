import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { moduleLinks } from './contract-imports';
import { usesOfDefinition, usesOfName } from './contract-uses';
import { FunctionNode } from './functions';
import { binding, member, Modules, nameIn, UNKNOWN } from './value-names';

/** Where the usages of a function can be, and the names it can have there; without names, any name. */
export interface UsageScope {
  files: ReadonlySet<string>;
  names?: ReadonlySet<string>;
}

class Links {
  private readonly entries = new Map<string, Set<string>>();

  add(from: string, to: string): void {
    const known = this.entries.get(from);
    if (known) known.add(to);
    else this.entries.set(from, new Set([to]));
  }

  from(place: string): ReadonlySet<string> {
    return this.entries.get(place) ?? new Set();
  }
}

/** Names of functions and variables at the top level, which are global in a script. */
function declaredNames(script: ts.SourceFile): string[] {
  const names = script.statements.flatMap((statement) => {
    if (ts.isVariableStatement(statement)) return statement.declarationList.declarations.map(({ name }) => name);
    return ts.isFunctionDeclaration(statement) || ts.isImportEqualsDeclaration(statement) ? [statement.name] : [];
  });
  return names.flatMap((name) => (name && ts.isIdentifier(name) ? [name.text] : []));
}

/**
 * Finds the usages that can influence the callback contract of a function from the syntax of the whole
 * repository, without type information. Members are matched by name alone, so it finds usages of
 * unrelated functions too; the type checker sorts them out. It must never miss a usage that the type
 * checker follows: where the syntax does not tell the name, the scope is the whole repository.
 */
export class ContractIndex {
  private readonly modules: Modules;
  private readonly passed = new Links();
  private readonly called = new Links();
  private readonly stored = new Links();
  /** Files that use a name, by name. */
  private readonly users = new Links();

  constructor(root: string, private readonly files: string[]) {
    this.modules = new Modules(files);
    const scripts: ts.SourceFile[] = [];
    for (const file of files) {
      const sf = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
      this.visit(sf, file);
      if (!ts.isExternalModule(sf)) scripts.push(sf);
    }
    for (const script of scripts) this.addGlobals(script);
  }

  private visit(node: ts.Node, file: string): void {
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) this.addName(node, file);
    for (const [from, to] of moduleLinks(node, { file, modules: this.modules })) this.stored.add(from, to);
    ts.forEachChild(node, (child) => this.visit(child, file));
  }

  private addName(node: ts.Identifier | ts.PrivateIdentifier, file: string): void {
    const { place, uses } = usesOfName(node, file);
    if (uses.passed) this.passed.add(place, file);
    if (uses.called) this.called.add(place, file);
    for (const other of uses.places) this.stored.add(place, other);
    this.users.add(node.text, file);
  }

  /** Other files use what a script declares without an import, also as `globalThis.name`. */
  private addGlobals(script: ts.SourceFile): void {
    for (const name of declaredNames(script)) {
      const place = binding(script.fileName, name);
      this.stored.add(place, member(name));
      for (const user of this.users.from(name)) this.stored.add(place, binding(user, name));
    }
  }

  /** All places that the function can reach. */
  private reach(start: string[]): string[] {
    const places = new Set(start);
    for (const place of places) for (const next of this.stored.from(place)) places.add(next);
    return [...places];
  }

  /** The usages that decide the contract; undefined when the function is never passed to a call. */
  scopeOf(file: string, node: FunctionNode): UsageScope | undefined {
    const definition = usesOfDefinition(node, file);
    const places = this.reach(definition.places);
    if (places.includes(UNKNOWN)) return { files: new Set(this.files) };
    const passed = places.flatMap((place) => [...this.passed.from(place)]);
    if (definition.passed) passed.push(file);
    if (passed.length === 0) return undefined;
    const called = places.flatMap((place) => [...this.called.from(place)]);
    return { files: new Set([...passed, ...called]), names: new Set(places.map(nameIn)) };
  }
}
