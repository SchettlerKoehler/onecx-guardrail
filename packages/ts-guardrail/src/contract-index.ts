import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { moduleLinks } from './contract-imports';
import { constantOf, usesOfDefinition, usesOfName } from './contract-uses';
import { FunctionNode } from './functions';
import { binding, exported, isScript, nameIn, property } from './value-names';

/** Where the usages of a function can be, and the names it can have there. */
export interface UsageScope {
  files: ReadonlySet<string>;
  names: ReadonlySet<string>;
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

/**
 * Finds the usages that can influence the callback contract of a function from the syntax of the whole
 * repository, without type information. Properties are matched by name alone, so it finds usages of
 * unrelated functions too; the type checker sorts them out.
 */
export class ContractIndex {
  private readonly passed = new Links();
  private readonly called = new Links();
  private readonly stored = new Links();
  private readonly keys = new Links();
  private readonly constants = new Links();
  /** Names bound in scripts are global: files that use a name, by name. */
  private readonly users = new Links();
  private readonly scripts = new Set<string>();

  constructor(root: string, files: string[]) {
    for (const file of files) {
      const sf = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
      if (isScript(sf)) this.scripts.add(file);
      this.visit(sf, file);
    }
  }

  private visit(node: ts.Node, file: string): void {
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) this.addName(node, file);
    else if (ts.isStringLiteralLike(node)) this.addConstant(node);
    for (const [from, to] of moduleLinks(node, file)) this.stored.add(from, to);
    ts.forEachChild(node, (child) => this.visit(child, file));
  }

  private addConstant(node: ts.StringLiteralLike): void {
    const constant = constantOf(node);
    if (constant) this.constants.add(constant[0], constant[1]);
  }

  private addName(node: ts.Identifier | ts.PrivateIdentifier, file: string): void {
    const { place, uses } = usesOfName(node, file);
    if (uses.passed) this.passed.add(place, file);
    if (uses.called) this.called.add(place, file);
    for (const key of uses.keys) this.keys.add(place, key);
    for (const other of uses.places) this.stored.add(place, other);
    this.users.add(node.text, file);
  }

  /** Places that a value reaches in one step: namespace members are properties, globals need no import. */
  private next(place: string): string[] {
    const name = nameIn(place);
    const places = [...this.stored.from(place), ...this.propertiesOf(this.keys.from(place))];
    if (place === exported(name)) places.push(property(name));
    const file = place.slice('binding:'.length, -name.length - 1);
    if (this.scripts.has(file)) places.push(...[...this.users.from(name)].map((user) => binding(user, name)));
    return places;
  }

  private propertiesOf(keys: Iterable<string>): string[] {
    return [...keys].flatMap((key) => [...this.constants.from(key)].map(property));
  }

  /** The usages that decide the contract; undefined when the function is never passed to a call. */
  scopeOf(file: string, node: FunctionNode): UsageScope | undefined {
    const definition = usesOfDefinition(node, file);
    const places = new Set([...definition.places, ...this.propertiesOf(definition.keys)]);
    for (const place of places) for (const next of this.next(place)) places.add(next);
    const list = [...places];
    const passed = list.flatMap((place) => [...this.passed.from(place)]);
    if (definition.passed) passed.push(file);
    if (passed.length === 0) return undefined;
    const called = list.flatMap((place) => [...this.called.from(place)]);
    return { files: new Set([...passed, ...called]), names: new Set(list.map(nameIn)) };
  }
}
