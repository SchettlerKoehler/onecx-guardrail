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

function exceeds(values: SignatureValues, thresholds: Thresholds): boolean {
  return values.parameters > thresholds.maxParameters || values.booleanFlags > 0;
}

/** `parameterCount` is the value of the lint rule, which includes a `this` parameter. */
export function signatureValues(found: FoundFunction, ctx: SignatureContext, parameterCount: number): SignatureValues {
  const { booleanFlags, thisParameters } = measureFunction(found.node, functionName(found.node));
  const declared = { parameters: Math.max(0, parameterCount - thisParameters), booleanFlags, unresolved: false };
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
