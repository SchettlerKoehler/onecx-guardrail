import * as ts from 'typescript';
import { FunctionRef } from './contracts';
import { collectFunctions, FoundFunction } from './functions';
import { ModuleReader } from './modules';

/** Parses like a TypeScript program, which drops the byte order mark: contracts are looked up by position. */
export function parse(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text.replace(/^\uFEFF/, ''), ts.ScriptTarget.Latest, true);
}

export function functionRefs(files: Iterable<string>, read: ModuleReader, wanted: (found: FoundFunction, file: string) => boolean): FunctionRef[] {
  return [...files].flatMap((file) => {
    const functions = collectFunctions(parse(file, read(file) ?? ''));
    return functions.filter((found) => wanted(found, file)).map(({ node }) => ({ file, node }));
  });
}
