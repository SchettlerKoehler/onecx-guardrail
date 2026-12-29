import * as ts from 'typescript';
import { CallbackContracts } from './contracts';
import { FoundFunction, functionName } from './functions';
import { isBooleanParameter, measureFunction } from './metrics';
import { Thresholds } from './types';

/**
 * Functions whose callback contract is resolved: all, those that exceed a limit without it, or the
 * given symbols. The other functions keep the values without contract.
 */
export type ContractScope = 'all' | 'exceeding' | ReadonlySet<string>;

export interface SignatureContext {
  file: string;
  thresholds: Thresholds;
  contracts?: CallbackContracts;
  contractScope: ContractScope;
}

/** Values of the rules that a callback contract can change. */
export interface SignatureValues {
  parameters: number;
  booleanFlags: number;
  unresolved: boolean;
}

/** Values without a callback contract. A `this` parameter is only a type annotation, it does not count. */
function declaredValues({ node }: FoundFunction): SignatureValues {
  const { booleanFlags, thisParameters } = measureFunction(node, functionName(node));
  return { parameters: node.parameters.length - thisParameters, booleanFlags, unresolved: false };
}

function exceeds(values: SignatureValues, { maxParameters }: Pick<Thresholds, 'maxParameters'>): boolean {
  return values.parameters > maxParameters || values.booleanFlags > 0;
}

/** Whether the function violates a signature rule unless a callback contract exempts it. */
export function exceedsSignature(found: FoundFunction, thresholds: Pick<Thresholds, 'maxParameters'>): boolean {
  return exceeds(declaredValues(found), thresholds);
}

export function signatureValues(found: FoundFunction, ctx: SignatureContext): SignatureValues {
  const declared = declaredValues(found);
  const scope = ctx.contractScope;
  const inScope = scope === 'exceeding' ? exceeds(declared, ctx.thresholds) : scope === 'all' || scope.has(found.symbol);
  if (!ctx.contracts || !inScope) return declared;
  const { required, booleanParameters, unresolved } = ctx.contracts.contract(ctx.file, found.node);
  const exemptFlags = found.node.parameters.filter((p) => !ts.isIdentifier(p.name) || p.name.text !== 'this').slice(0, required)
    .filter((parameter, index) => booleanParameters.has(index) && isBooleanParameter(parameter)).length;
  const values = {
    parameters: Math.max(0, declared.parameters - required),
    booleanFlags: Math.max(0, declared.booleanFlags - exemptFlags),
    unresolved,
  };
  return { ...values, unresolved: unresolved && exceeds(values, ctx.thresholds) };
}
