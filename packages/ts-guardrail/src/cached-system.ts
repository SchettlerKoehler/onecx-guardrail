import * as ts from 'typescript';

function cached<T>(read: (name: string) => T): (name: string) => T {
  const known = new Map<string, T>();
  return (name) => {
    if (!known.has(name)) known.set(name, read(name));
    return known.get(name) as T;
  };
}

export type FileSystem = ts.System & { realpath: (name: string) => string };

/**
 * File system of one run. Every program probes the same, mostly missing, paths for the installed
 * dependencies, and nothing that it looks at changes during a run.
 */
export function cachedSystem(): FileSystem {
  return {
    ...ts.sys,
    fileExists: cached((name) => ts.sys.fileExists(name)),
    directoryExists: cached((name) => ts.sys.directoryExists(name)),
    getDirectories: cached((name) => ts.sys.getDirectories(name)),
    realpath: cached((name) => ts.sys.realpath ? ts.sys.realpath(name) : name),
  };
}
