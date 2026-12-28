import * as path from 'node:path';
import * as ts from 'typescript';
import { ContractProgram, ProjectFiles } from './contract-program';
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

function functionKey(fileName: string, node: FunctionNode): string {
  return `${path.resolve(fileName)}:${node.pos}`;
}

class Project {
  private readonly checker: ts.TypeChecker;
  private readonly resolver: ContractResolver;
  private readonly usages = new Map<FunctionNode, Usage[]>();

  constructor(program: ts.Program, config: string | undefined, localFiles: ReadonlySet<string>) {
    this.checker = program.getTypeChecker();
    this.resolver = new ContractResolver(program, localFiles);
    for (const sf of program.getSourceFiles()) {
      if (!sf.isDeclarationFile && !program.isSourceFileFromExternalLibrary(sf) &&
          ts.findConfigFile(path.dirname(sf.fileName), ts.sys.fileExists) === config) this.visit(sf);
    }
  }

  private symbolFor(node: ts.Expression): ts.Symbol | undefined {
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

  private add(node: FunctionNode | undefined, usage: Usage): void {
    if (!node) return;
    const usages = this.usages.get(node) ?? [];
    usages.push(usage);
    this.usages.set(node, usages);
  }

  private objectMember(call: Invocation, object: ts.ObjectLiteralExpression, property: ts.ObjectLiteralElementLike): void {
    if (ts.isPropertyAssignment(property)) return this.callbackArguments(call, property.initializer);
    if (!ts.isMethodDeclaration(property) && !ts.isShorthandPropertyAssignment(property)) return;
    const name = property.name;
    if (!ts.isIdentifier(name) && !ts.isStringLiteralLike(name) && !ts.isNumericLiteral(name)) return;
    const symbol = this.checker.getContextualType(object)?.getProperty(name.text);
    const contextual = symbol && this.checker.getTypeOfSymbolAtLocation(symbol, object);
    const callback = ts.isMethodDeclaration(property) ? property : this.functionFor(property.name);
    this.add(callback, { call, argument: object, contextual });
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

function mergeContracts(a: Contract, b: Contract): Contract {
  return {
    required: Math.min(a.required, b.required),
    booleanParameters: new Set([...a.booleanParameters].filter((index) => b.booleanParameters.has(index))),
    unresolved: a.unresolved || b.unresolved,
  };
}

const NO_CONTRACT: Contract = { required: 0, booleanParameters: new Set(), unresolved: false };

/**
 * Contracts of all functions passed as callbacks, including usages outside the inspected set.
 * A program with its dependencies takes hundreds of megabytes, so only one tsconfig's program is
 * alive at a time and nothing kept here may refer to its nodes, types or symbols.
 */
export class CallbackContracts {
  private readonly programs: ContractProgram;
  private combined: Map<string, Contract> | undefined;

  constructor(private readonly root: string, private readonly files: string[], dependenciesRoot = root) {
    this.programs = new ContractProgram(root, dependenciesRoot);
  }

  contract(file: string, node: FunctionNode): Contract {
    this.combined ??= this.collect();
    return this.combined.get(functionKey(path.join(this.root, file), node)) ?? NO_CONTRACT;
  }

  private projects(): ProjectFiles[] {
    const projects = new Map<string | undefined, ProjectFiles>();
    for (const file of this.files) {
      const config = ts.findConfigFile(path.dirname(path.join(this.root, file)), ts.sys.fileExists);
      const project = projects.get(config) ?? { config, files: [] };
      project.files.push(file);
      projects.set(config, project);
    }
    return [...projects.values()];
  }

  private collect(): Map<string, Contract> {
    const localFiles = new Set(this.files.map((file) => path.resolve(this.root, file)));
    const combined = new Map<string, Contract>();
    for (const files of this.projects()) {
      const project = new Project(this.programs.create(files), files.config, localFiles);
      for (const [key, contract] of project.contracts()) {
        const previous = combined.get(key);
        combined.set(key, previous ? mergeContracts(previous, contract) : contract);
      }
    }
    return combined;
  }
}
