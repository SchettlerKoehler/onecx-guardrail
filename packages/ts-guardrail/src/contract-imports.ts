import * as ts from 'typescript';
import { binding, DEFAULT, exportPlaces, literalText, member, Modules } from './value-names';

/** A value that is available in a second place. */
export type Link = [from: string, to: string];

export interface ModuleContext {
  file: string;
  modules: Modules;
}

/** The module that a `require('...')` call loads. */
function requiredModule(node: ts.Expression | undefined): string | undefined {
  const isRequire = node && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require';
  return isRequire ? literalText(node.arguments[0]) : undefined;
}

function specifierLinks(node: ts.ImportSpecifier | ts.ExportSpecifier, { file, modules }: ModuleContext): Link[] {
  const declaration = ts.isImportSpecifier(node) ? node.parent.parent.parent : node.parent.parent;
  const module = literalText(declaration.moduleSpecifier);
  const original = (node.propertyName ?? node.name).text;
  const from = module === undefined ? binding(file, original) : modules.imported(file, module, original);
  const to = ts.isImportSpecifier(node) ? [binding(file, node.name.text)] : exportPlaces(file, node.name.text);
  return to.map((place) => [from, place]);
}

/** `import a = b` and `import a = b.c`, also with `export`. */
function entityLinks(node: ts.ImportEqualsDeclaration, name: ts.EntityName, file: string): Link[] {
  const from = ts.isIdentifier(name) ? binding(file, name.text) : member(name.right.text);
  return [binding(file, node.name.text), ...exportPlaces(file, node.name.text)].map((place) => [from, place]);
}

/** `import a from`, `import * as a from`, `import a = require()` and `const a = require()` can all name a default export. */
function wholeModule(node: ts.Node): string | undefined {
  if (ts.isImportClause(node)) return literalText(node.parent.moduleSpecifier);
  if (ts.isNamespaceImport(node)) return literalText(node.parent.parent.moduleSpecifier);
  if (ts.isVariableDeclaration(node)) return requiredModule(node.initializer);
  const external = ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference);
  return external ? literalText(node.moduleReference.expression) : undefined;
}

function requiredNames(pattern: ts.BindingName, { file, modules }: ModuleContext, module: string): Link[] {
  if (!ts.isObjectBindingPattern(pattern)) return [];
  return pattern.elements.flatMap((element): Link[] => {
    const original = element.propertyName ?? element.name;
    const name = ts.isIdentifier(original) ? original.text : literalText(original);
    return name !== undefined && ts.isIdentifier(element.name)
      ? [[modules.imported(file, module, name), binding(file, element.name.text)]] : [];
  });
}

function wholeModuleLinks(node: ts.Node, ctx: ModuleContext, module: string): Link[] {
  if (ts.isVariableDeclaration(node) && !ts.isIdentifier(node.name)) return requiredNames(node.name, ctx, module);
  const { name } = node as ts.Node & { name?: ts.Node };
  if (!name || !ts.isIdentifier(name)) return [];
  const isExported = ts.isImportEqualsDeclaration(node) && node.modifiers;
  const to = [binding(ctx.file, name.text), ...(isExported ? exportPlaces(ctx.file, name.text) : [])];
  return to.map((place) => [ctx.modules.imported(ctx.file, module, DEFAULT), place]);
}

/** Links that an import, export or `require` makes between modules. */
export function moduleLinks(node: ts.Node, ctx: ModuleContext): Link[] {
  if (ts.isImportSpecifier(node) || ts.isExportSpecifier(node)) return specifierLinks(node, ctx);
  if (ts.isImportEqualsDeclaration(node) && !ts.isExternalModuleReference(node.moduleReference)) {
    return entityLinks(node, node.moduleReference, ctx.file);
  }
  const module = wholeModule(node);
  return module === undefined ? [] : wholeModuleLinks(node, ctx, module);
}
