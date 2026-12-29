import * as ts from 'typescript';
import { fanOut } from './fanout';
import { isBooleanParameter } from './metrics';
import { ModuleReader } from './modules';
import { GuardrailConfig } from './types';

/** Signatures without a body count too: the lint rule attributes their parameters to the function around them. */
function mayNeedContract(node: ts.Node, maxParameters: number): boolean {
  const exceeds = ts.isFunctionLike(node) && (node.parameters.length > maxParameters || node.parameters.some(isBooleanParameter));
  return exceeds || Boolean(ts.forEachChild(node, (child) => mayNeedContract(child, maxParameters)));
}

/**
 * Whether a file that is the same as in HEAD can violate a limit that it did not violate there. Only
 * the fan-out (barrels are looked through) and the callback contracts depend on other files.
 */
export function dependsOnOtherFiles(file: string, source: { config: GuardrailConfig; read: ModuleReader }): boolean {
  const { thresholds } = source.config;
  const sf = ts.createSourceFile(file, source.read(file) ?? '', ts.ScriptTarget.Latest, true);
  return fanOut(sf, source.read, file) > thresholds.maxFanOut ||
    mayNeedContract(sf, thresholds.maxParameters);
}
