import * as ts from 'typescript';
import { binding, DEFAULT, exportPlaces, importedPlace, literalText } from './value-names';

/** A value that is available in a second place. */
export type Link = [from: string, to: string];

/** The module that a `require('...')` call loads. */
function requiredModule(node: ts.Expression | undefined): string | undefined {
  const isRequire = node && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require';
  return isRequire ? literalText(node.arguments[0]) : undefined;
}

function specifierLinks(node: ts.ImportSpecifier | ts.ExportSpecifier, file: string): Link[] {
  const declaration = ts.isImportSpecifier(node) ? node.parent.parent.parent : node.parent.parent;
  const module = literalText(declaration.moduleSpecifier);
  const original = (node.propertyName ?? node.name).text;
  const from = module === undefined ? binding(file, original) : importedPlace(file, module, original);
  const to = ts.isImportSpecifier(node) ? [binding(file, node.name.text)] : exportPlaces(file, node.name.text);
  return to.map((place) => [from, place]);
}

/** `import a from`, `import * as a from`, `import a = require()` and `const a = require()` can all name a default export. */
function wholeModule(node: ts.Node): string | undefined {
  if (ts.isImportClause(node)) return literalText(node.parent.moduleSpecifier);
  if (ts.isNamespaceImport(node)) return literalText(node.parent.parent.moduleSpecifier);
  if (ts.isVariableDeclaration(node)) return requiredModule(node.initializer);
  const external = ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference);
  return external ? literalText(node.moduleReference.expression) : undefined;
}

function requiredNames(node: ts.VariableDeclaration, file: string): Link[] {
  if (!ts.isObjectBindingPattern(node.name)) return [];
  return node.name.elements.flatMap((element): Link[] => {
    const original = element.propertyName ?? element.name;
    return ts.isIdentifier(original) && ts.isIdentifier(element.name)
      ? [[importedPlace(file, '', original.text), binding(file, element.name.text)]] : [];
  });
}

/** Links that an import, export or `require` makes between modules. */
export function moduleLinks(node: ts.Node, file: string): Link[] {
  if (ts.isImportSpecifier(node) || ts.isExportSpecifier(node)) return specifierLinks(node, file);
  const module = wholeModule(node);
  if (module === undefined) return [];
  if (ts.isVariableDeclaration(node) && !ts.isIdentifier(node.name)) return requiredNames(node, file);
  const { name } = node as ts.Node & { name?: ts.Node };
  return name && ts.isIdentifier(name) ? [[importedPlace(file, module, DEFAULT), binding(file, name.text)]] : [];
}
