import * as ts from 'typescript';
import { FunctionNode } from './functions';
import { binding, DEFAULT, exportPlaces, isJavaScript, literalText, member, UNKNOWN } from './value-names';

/** What the syntax around an expression does with its value, as far as callback contracts care. */
export interface Uses {
  /** An argument of a call, also inside an object or array literal. */
  passed: boolean;
  /** Called directly, or through `call`, `apply` or `bind`. */
  called: boolean;
  /** Where the value is stored. */
  places: string[];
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

/** Follows one value through the syntax around it. */
class Follower {
  readonly uses: Uses = { passed: false, called: false, places: [] };

  constructor(private readonly file: string) {}

  private store(...places: string[]): void {
    this.uses.places.push(...places);
  }

  storeInBinding(name: ts.Node, statement: ts.Node): void {
    if (!ts.isIdentifier(name)) return;
    this.store(binding(this.file, name.text));
    if (hasModifier(statement, ts.SyntaxKind.ExportKeyword)) this.store(...exportPlaces(this.file, name.text));
  }

  storeInMember(name: ts.PropertyName): void {
    const key = ts.isComputedPropertyName(name) ? name.expression : name;
    const text = literalText(key) ?? (key === name && (ts.isIdentifier(key) || ts.isPrivateIdentifier(key)) ? key.text : undefined);
    if (text !== undefined) this.store(...exportPlaces(this.file, text));
    else if (!key.getText().startsWith('Symbol.')) this.store(UNKNOWN);
  }

  storeInDefaultExport(): void {
    this.store(...exportPlaces(this.file, DEFAULT));
  }

  /** What happens to an object matters for its members: `external({ run: f })` passes f. */
  storeInObject(name: ts.PropertyName, object: ts.Node): void {
    this.storeInMember(name);
    this.follow(object);
  }

  /** `f.call(...)` and `f.apply(...)` call f; `f.bind(...)` is another value that stands for f. */
  private access(node: ts.PropertyAccessExpression): void {
    const callee = outermost(node);
    if (!ts.isCallExpression(callee.parent) || callee.parent.expression !== callee) return;
    if (node.name.text === 'call' || node.name.text === 'apply') this.uses.called = true;
    else if (node.name.text === 'bind') this.follow(callee.parent);
  }

  /** `module.exports = f`, `exports.name = f` and the like, which only JavaScript has. */
  private assignment(assigned: ts.BinaryExpression): void {
    if (!isJavaScript(this.file)) return;
    const { left } = assigned;
    if (left.getText() === 'module.exports') this.storeInDefaultExport();
    else if (ts.isPropertyAccessExpression(left)) this.store(...exportPlaces(this.file, left.name.text));
    else if (ts.isElementAccessExpression(left)) this.store(...this.elementPlaces(left));
    this.follow(assigned);
  }

  private elementPlaces({ argumentExpression }: ts.ElementAccessExpression): string[] {
    const name = literalText(argumentExpression);
    return name === undefined ? [UNKNOWN] : exportPlaces(this.file, name);
  }

  private storage(parent: ts.Node, node: ts.Node): void {
    if (ts.isExportAssignment(parent)) this.storeInDefaultExport();
    else if (ts.isArrayLiteralExpression(parent)) this.follow(parent);
    else if (ts.isBinaryExpression(parent) && parent.right === node) this.assignment(parent);
    else if ((parent as ts.Node & { initializer?: ts.Node }).initializer === node) this.initialization(parent);
  }

  private initialization(parent: ts.Node): void {
    if (ts.isPropertyAssignment(parent)) this.storeInObject(parent.name, parent.parent);
    else if (ts.isPropertyDeclaration(parent)) this.storeInMember(parent.name);
    else if (ts.isVariableDeclaration(parent)) this.storeInBinding(parent.name, parent.parent.parent);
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
    follower.storeInObject(parent.name, parent.parent);
    return { place: binding(file, name.text), uses: follower.uses };
  }
  const isMember = ts.isPropertyAccessExpression(parent) && parent.name === name;
  follower.follow(isMember ? parent : name);
  return { place: isMember ? member(name.text) : binding(file, name.text), uses: follower.uses };
}

/** Uses of a function at the place of its definition, including the names it is defined with. */
export function usesOfDefinition(node: FunctionNode, file: string): Uses {
  const follower = new Follower(file);
  if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) {
    if (node.name) follower.storeInBinding(node.name, node);
    if (hasModifier(node, ts.SyntaxKind.DefaultKeyword)) follower.storeInDefaultExport();
  } else if (!ts.isConstructorDeclaration(node) && !ts.isArrowFunction(node)) {
    if (ts.isObjectLiteralExpression(node.parent)) follower.storeInObject(node.name, node.parent);
    else follower.storeInMember(node.name);
  }
  if (ts.isFunctionExpression(node) || ts.isArrowFunction(node)) follower.follow(node);
  return follower.uses;
}
