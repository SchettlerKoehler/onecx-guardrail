import * as path from 'node:path';
import * as ts from 'typescript';

/**
 * The places a value can be stored in, as strings. A binding is only visible in its file; exports and
 * properties are matched by name in the whole repository, whatever they belong to.
 */
export const DEFAULT = 'default';
const ANY_PACKAGE = 'default:package';

export function binding(file: string, name: string): string {
  return `binding:${file}:${name}`;
}

export function property(name: string): string {
  return `property:${name}`;
}

export function exported(name: string): string {
  return `export:${name}`;
}

/** The bare name in a place; a default export has none, it is always bound to a name first. */
export function nameIn(place: string): string {
  return place.slice(place.lastIndexOf(':') + 1);
}

function defaultOf(module: string): string {
  return `default:./${module.replace(/\.[cm]?[jt]sx?$/, '')}`;
}

/** Places of what a file exports under a name; importers name the default export by the module. */
export function exportPlaces(file: string, name: string): string[] {
  if (name !== DEFAULT) return [exported(name)];
  return [exported(name), ANY_PACKAGE, defaultOf(file), defaultOf(file.replace(/\/?index\.[^/]*$/, ''))];
}

/** Place of what another module exports under a name; a path alias can lead to any file. */
export function importedPlace(file: string, specifier: string, name: string): string {
  if (name !== DEFAULT) return exported(name);
  if (!/^\.\.?(?:\/|$)/.test(specifier)) return ANY_PACKAGE;
  return defaultOf(path.posix.join(path.posix.dirname(file), specifier).replace(/^\.$|\/$/, ''));
}

export function literalText(node: ts.Node | undefined): string | undefined {
  return node && (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) ? node.text : undefined;
}

/** Whether top-level declarations of the file are visible in other files without an import. */
export function isScript(sf: ts.SourceFile): boolean {
  return !ts.isExternalModule(sf) && !/\b(?:require\s*\(|exports\b)/.test(sf.text);
}
