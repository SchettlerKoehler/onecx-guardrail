import * as path from 'node:path';
import * as ts from 'typescript';

/**
 * The places a value can be stored in, as strings. A binding is only visible in its file. Members are
 * exports and properties: both can be read with `a.name`, and `export =` turns properties into exports.
 * They are matched by name in the whole repository, whatever they belong to.
 */
export const DEFAULT = 'default';
/** A place that the syntax does not tell, such as a computed property. */
export const UNKNOWN = 'unknown:';
/** The default export of a module that is not imported by the path of a known file. */
const ANY_MODULE = 'module:';

export function binding(file: string, name: string): string {
  return `binding:${file}:${name}`;
}

/** The file that a binding belongs to; undefined for other places. */
export function bindingFile(place: string): string | undefined {
  return /^binding:(.*):[^:]*$/s.exec(place)?.[1];
}

export function member(name: string): string {
  return `member:${name}`;
}

/** The bare name in a place; a default export has none, it is always bound to a name first. */
export function nameIn(place: string): string {
  return place.slice(place.lastIndexOf(':') + 1);
}

function moduleOf(file: string): string {
  return `${ANY_MODULE}${file.replace(/\.[cm]?[jt]sx?$/, '')}`;
}

/** Places of what a file exports under a name; importers name the default export by the module. */
export function exportPlaces(file: string, name: string): string[] {
  return name === DEFAULT ? [member(name), ANY_MODULE, moduleOf(file)] : [member(name)];
}

/** Finds the places that imports refer to. */
export class Modules {
  private readonly known: ReadonlySet<string>;

  /** `files` are those that a relative path without extension identifies. */
  constructor(files: string[]) {
    this.known = new Set(files.map(moduleOf));
  }

  /**
   * Place of what another module exports under a name. Aliases, packages, directories and `rootDirs`
   * can lead to any file, so only a path that is exactly a known file identifies the module.
   */
  imported(file: string, specifier: string, name: string): string {
    if (name !== DEFAULT) return member(name);
    const module = moduleOf(path.posix.join(path.posix.dirname(file), specifier));
    return /^\.\.?\//.test(specifier) && this.known.has(module) ? module : ANY_MODULE;
  }
}

export function literalText(node: ts.Node | undefined): string | undefined {
  return node && (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) ? node.text : undefined;
}

export function isJavaScript(file: string): boolean {
  return /\.[cm]?jsx?$/.test(file);
}
