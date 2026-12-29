import * as path from 'node:path';
import * as ts from 'typescript';
import { Contract, ContractResolver, Invocation, Usage } from './contract-signatures';
import { FunctionNode, isFunctionNode } from './functions';

function unwrapped(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) || ts.isNonNullExpression(current) || ts.isSatisfiesExpression(current)) {
    current = current.expression;
  }
  return current;
}

function initializer(declaration: ts.Declaration): ts.Expression | undefined {
  if (ts.isVariableDeclaration(declaration) || ts.isPropertyDeclaration(declaration) || ts.isPropertyAssignment(declaration)) {
    return declaration.initializer;
  }
  return undefined;
}

/** Identifies a function across programs. */
export function functionKey(fileName: string, node: FunctionNode): string {
  return `${path.resolve(fileName)}:${node.pos}`;
}

/** The usages to look at in one project. */
export interface Search {
  /** Absolute paths. */
  files: ReadonlySet<string>;
  /** Names that can lead to a requested function; undefined for any name. */
  names?: ReadonlySet<string>;
  /** Keys of the requested functions. */
  functions: ReadonlySet<string>;
}

/** Collects the usages of the requested functions in one program and resolves their contracts. */
export class ProjectUsages {
  private readonly checker: ts.TypeChecker;
  private readonly resolver: ContractResolver;
  private readonly usages = new Map<FunctionNode, Usage[]>();

  constructor(program: ts.Program, private readonly search: Search) {
    this.checker = program.getTypeChecker();
    this.resolver = new ContractResolver(program);
    for (const file of search.files) {
      const sf = program.getSourceFile(file);
      if (sf) this.visit(sf);
    }
  }

  private isRelevant(node: ts.Expression): boolean {
    if (!this.search.names) return true;
    const name = ts.isPropertyAccessExpression(node) ? node.name : node;
    return (ts.isIdentifier(name) || ts.isPrivateIdentifier(name)) && this.search.names.has(name.text);
  }

  private symbolFor(node: ts.Expression): ts.Symbol | undefined {
    if (!this.isRelevant(node)) return undefined;
    const symbol = ts.isIdentifier(node) && ts.isShorthandPropertyAssignment(node.parent)
      ? this.checker.getShorthandAssignmentValueSymbol(node.parent) : this.checker.getSymbolAtLocation(node);
    return symbol && (symbol.flags & ts.SymbolFlags.Alias) ? this.checker.getAliasedSymbol(symbol) : symbol;
  }

  private functionFor(expression: ts.Expression, seen = new Set<ts.Symbol>()): FunctionNode | undefined {
    const node = unwrapped(expression);
    if (isFunctionNode(node)) return node;
    const symbol = this.symbolFor(node);
    if (!symbol || seen.has(symbol)) return undefined;
    seen.add(symbol);
    for (const declaration of symbol.declarations ?? []) {
      if (isFunctionNode(declaration) && declaration.body) return declaration;
      const value = initializer(declaration);
      const found = value && this.functionFor(value, seen);
      if (found) return found;
    }
    return undefined;
  }

  private bindTarget(expression: ts.Expression, seen = new Set<ts.Symbol>()): ts.Expression | undefined {
    const node = unwrapped(expression);
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'bind') {
      return node.expression.expression;
    }
    const symbol = this.symbolFor(node);
    if (!symbol || seen.has(symbol)) return undefined;
    seen.add(symbol);
    for (const declaration of symbol.declarations ?? []) {
      const value = initializer(declaration);
      const target = value && this.bindTarget(value, seen);
      if (target) return target;
    }
    return undefined;
  }

  private calledFunction(expression: ts.Expression): FunctionNode | undefined {
    const found = this.functionFor(expression);
    if (found) return found;
    const target = this.bindTarget(expression);
    return target && this.functionFor(target);
  }

  private isRequested(node: FunctionNode): boolean {
    return this.search.functions.has(functionKey(node.getSourceFile().fileName, node));
  }

  private add(node: FunctionNode | undefined, usage: Usage): void {
    if (!node || !this.isRequested(node)) return;
    const usages = this.usages.get(node) ?? [];
    usages.push(usage);
    this.usages.set(node, usages);
  }

  private objectMember(call: Invocation, object: ts.ObjectLiteralExpression, property: ts.ObjectLiteralElementLike): void {
    if (ts.isPropertyAssignment(property)) this.callbackArguments(call, property.initializer);
    else if (ts.isMethodDeclaration(property) || ts.isShorthandPropertyAssignment(property)) this.addMember(call, object, property);
  }

  private addMember(call: Invocation, object: ts.ObjectLiteralExpression, member: ts.MethodDeclaration | ts.ShorthandPropertyAssignment): void {
    const { name } = member;
    if (!ts.isIdentifier(name) && !ts.isStringLiteralLike(name) && !ts.isNumericLiteral(name)) return;
    const callback = ts.isMethodDeclaration(member) ? member : this.functionFor(member.name);
    if (!callback || !this.isRequested(callback)) return;
    this.add(callback, { call, argument: object, contextual: this.memberType(object, name.text) });
  }

  private memberType(object: ts.ObjectLiteralExpression, name: string): ts.Type | undefined {
    const symbol = this.checker.getContextualType(object)?.getProperty(name);
    return symbol && this.checker.getTypeOfSymbolAtLocation(symbol, object);
  }

  private callbackArguments(call: Invocation, argument: ts.Expression): void {
    const expression = unwrapped(argument);
    this.add(this.functionFor(expression), { call, argument: expression });
    if (ts.isObjectLiteralExpression(expression)) {
      for (const property of expression.properties) this.objectMember(call, expression, property);
    } else if (ts.isArrayLiteralExpression(expression)) {
      for (const element of expression.elements) {
        if (!ts.isSpreadElement(element) && !ts.isOmittedExpression(element)) this.callbackArguments(call, element);
      }
    }
  }

  private visit(node: ts.Node): void {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      this.add(this.calledFunction(node.expression), 'direct');
      if (ts.isPropertyAccessExpression(node.expression) &&
          (node.expression.name.text === 'call' || node.expression.name.text === 'apply')) {
        this.add(this.calledFunction(node.expression.expression), 'direct');
      }
      for (const argument of node.arguments ?? []) {
        if (!ts.isSpreadElement(argument)) this.callbackArguments(node, argument);
      }
    }
    ts.forEachChild(node, (child) => this.visit(child));
  }

  contracts(): Array<[string, Contract]> {
    return [...this.usages].map(([node, usages]) =>
      [functionKey(node.getSourceFile().fileName, node), this.resolver.resolve(usages)]);
  }
}
