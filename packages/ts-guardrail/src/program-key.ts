import * as path from 'node:path';
import * as ts from 'typescript';
import { FileSystem } from './cached-system';

/** Options that only change the output or the reported diagnostics, not the types. */
const WITHOUT_EFFECT = new Set<string>([
  'configFilePath', 'declaration', 'declarationMap', 'sourceMap', 'inlineSources', 'inlineSourceMap', 'tsBuildInfoFile',
  'composite', 'incremental', 'noEmit', 'noEmitOnError', 'removeComments', 'importHelpers', 'emitDecoratorMetadata',
  'noUnusedLocals', 'noUnusedParameters', 'noImplicitReturns', 'noFallthroughCasesInSwitch', 'skipLibCheck',
]);
/** TypeScript maps `exports` and `imports` of the own package from output files back to source files. */
const OUTPUT_LAYOUT = new Set<string>(['rootDir', 'outDir', 'declarationDir']);

function mapsOutput(config: string, system: FileSystem): boolean {
  const manifest = ts.findConfigFile(path.dirname(config), system.fileExists, 'package.json');
  return /"(?:exports|imports)"\s*:/.test((manifest && system.readFile(manifest)) ?? '');
}

/** The declarations that a program includes without an import; the same `types` can be other packages elsewhere. */
function globalTypes(config: string | undefined, options: ts.CompilerOptions, system: FileSystem): string[] {
  const container = path.join(config ? path.dirname(config) : system.getCurrentDirectory(), '__inferred type names__.ts');
  return ts.getAutomaticTypeDirectiveNames(options, system).map((name) =>
    ts.resolveTypeReferenceDirective(name, container, options, system).resolvedTypeReferenceDirective?.resolvedFileName ?? name);
}

/** Projects with the same root files and the same key have the same types, so one program serves all of them. */
export function programKey(config: string | undefined, options: ts.CompilerOptions, system: FileSystem): string {
  const ignored = config && mapsOutput(config, system) ? WITHOUT_EFFECT : new Set([...WITHOUT_EFFECT, ...OUTPUT_LAYOUT]);
  const relevant = Object.entries(options).filter(([name]) => !ignored.has(name)).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([relevant, globalTypes(config, options, system)]);
}
