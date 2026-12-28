import * as ts from 'typescript';
import { FunctionNode } from './functions';
import { binding, DEFAULT, exportPlaces, literalText, property } from './value-names';

/** What the syntax around an expression does with its value, as far as callback contracts care. */
export interface Uses {
  /** An argument of a call, also inside an object or array literal. */
  passed: boolean;
  /** Called directly, or through `call`, `apply` or `bind`. */
  called: boolean;
  /** Where the value is stored. */
  places: string[];
  /** Constants that hold the name of the property it is stored in: `{ [KEY]: f }`. */
  keys: string[];
}

function outermost(node: ts.Node): ts.Node {
  let current = node;
  while (ts.isParenthesizedExpression(current.parent) || ts.isAsExpression(current.parent) ||
    ts.isTypeAssertionExpression(current.parent) || ts.isNonNullExpression(current.parent) || ts.isSatisfiesExpression(current.parent)) {
    current = current.parent;
  }
  return current;
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === kind);
}

/** The constant (variable, property, enum member or literal type) that a string literal is the value of, as [name, value]. */
export function constantOf(literal: ts.StringLiteralLike): [string, string] | undefined {
  const holder = ts.isLiteralTypeNode(literal.parent) ? literal.parent.parent : outermost(literal).parent;
  const { name } = holder as ts.Node & { name?: ts.Node };
  return name && name !== literal && (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) ? [name.text, literal.text] : undefined;
}

/** Follows one value through the syntax around it. */
class Follower {
  readonly uses: Uses = { passed: false, called: false, places: [], keys: [] };

  constructor(private readonly file: string) {}

  private store(...places: string[]): void {
    this.uses.places.push(...places);
  }

  storeInBinding(name: ts.Node, statement: ts.Node): void {
    if (!ts.isIdentifier(name)) return;
    this.store(binding(this.file, name.text));
    if (hasModifier(statement, ts.SyntaxKind.ExportKeyword)) this.store(...exportPlaces(this.file, name.text));
  }

  storeInProperty(name: ts.PropertyName): void {
    const key = ts.isComputedPropertyName(name) ? name.expression : name;
    const text = literalText(key) ?? (key === name && (ts.isIdentifier(key) || ts.isPrivateIdentifier(key)) ? key.text : undefined);
    if (text !== undefined) this.store(property(text));
    else if (ts.isIdentifier(key)) this.uses.keys.push(key.text);
    else if (ts.isPropertyAccessExpression(key)) this.uses.keys.push(key.name.text);
  }

  storeInDefaultExport(): void {
    this.store(...exportPlaces(this.file, DEFAULT));
  }

  /** A member of `module.exports = { ... }` or `export = { ... }` can be imported by its name. */
  member(name: ts.PropertyName, object: ts.Node): void {
    this.storeInProperty(name);
    const { parent } = outermost(object);
    const isExport = ts.isExportAssignment(parent) || (ts.isBinaryExpression(parent) && parent.left.getText() === 'module.exports');
    if (isExport && ts.isIdentifier(name)) this.store(...exportPlaces(this.file, name.text));
    this.follow(object);
  }

  /** `f.call(...)` and `f.apply(...)` call f; `f.bind(...)` is another value that stands for f. */
  private access(node: ts.PropertyAccessExpression): void {
    const callee = outermost(node);
    if (!ts.isCallExpression(callee.parent) || callee.parent.expression !== callee) return;
    if (node.name.text === 'call' || node.name.text === 'apply') this.uses.called = true;
    else if (node.name.text === 'bind') this.follow(callee.parent);
  }

  /** CommonJS exports: `module.exports = f` and `exports.name = f`. */
  private assignment({ left }: ts.BinaryExpression): void {
    if (!ts.isPropertyAccessExpression(left) || !/^(?:module\.)?exports\b/.test(left.getText())) return;
    this.store(...exportPlaces(this.file, left.getText() === 'module.exports' ? DEFAULT : left.name.text));
  }

  private storage(parent: ts.Node, node: ts.Node): void {
    if (ts.isPropertyAssignment(parent) && parent.initializer === node) this.member(parent.name, parent.parent);
    else if (ts.isPropertyDeclaration(parent) && parent.initializer === node) this.storeInProperty(parent.name);
    else if (ts.isVariableDeclaration(parent) && parent.initializer === node) this.storeInBinding(parent.name, parent.parent.parent);
    else if (ts.isExportAssignment(parent)) this.storeInDefaultExport();
    else if (ts.isBinaryExpression(parent)) this.assignment(parent);
    else if (ts.isArrayLiteralExpression(parent)) this.follow(parent);
  }

  follow(expression: ts.Node): void {
    const node = outermost(expression);
    const { parent } = node;
    if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
      if (parent.expression === node) this.uses.called = true;
      else this.uses.passed = true;
    } else if (ts.isPropertyAccessExpression(parent) && parent.expression === node) this.access(parent);
    else this.storage(parent, node);
  }
}

/** The place a name refers to where it is used as an expression, and what happens to the value there. */
export function usesOfName(name: ts.Identifier | ts.PrivateIdentifier, file: string): { place: string; uses: Uses } {
  const { parent } = name;
  const follower = new Follower(file);
  if (ts.isShorthandPropertyAssignment(parent)) {
    follower.member(parent.name, parent.parent);
    return { place: binding(file, name.text), uses: follower.uses };
  }
  const isMember = ts.isPropertyAccessExpression(parent) && parent.name === name;
  follower.follow(isMember ? parent : name);
  return { place: isMember ? property(name.text) : binding(file, name.text), uses: follower.uses };
}

/** Uses of a function at the place of its definition, including the names it is defined with. */
export function usesOfDefinition(node: FunctionNode, file: string): Uses {
  const follower = new Follower(file);
  if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) {
    if (node.name) follower.storeInBinding(node.name, node);
    if (hasModifier(node, ts.SyntaxKind.DefaultKeyword)) follower.storeInDefaultExport();
  } else if (!ts.isConstructorDeclaration(node) && !ts.isArrowFunction(node)) {
    if (ts.isObjectLiteralExpression(node.parent)) follower.member(node.name, node.parent);
    else follower.storeInProperty(node.name);
  }
  if (ts.isFunctionExpression(node) || ts.isArrowFunction(node)) follower.follow(node);
  return follower.uses;
}
