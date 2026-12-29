import * as crypto from 'node:crypto';
import * as path from 'node:path';
import type { GraphInput } from './graph';

export interface CloneSide {
  file: string;
  start: number;
  end: number;
}

export interface Clone {
  key: string;
  a: CloneSide;
  b: CloneSide;
}

interface RawSide {
  sourceId: string;
  start: { line: number };
  end: { line: number };
  fragment?: string;
}

interface RawClone {
  duplicationA: RawSide;
  duplicationB: RawSide;
}

interface Jscpd {
  detectClones(options: Record<string, unknown>, store: MissStore): Promise<RawClone[]>;
}

const NOT_FOUND = new Error('not found');

/**
 * In-memory store for jscpd. Its own one creates an error with a stack trace for every token that
 * occurs for the first time, which takes about a third of the detection time.
 */
class MissStore {
  private readonly namespaces = new Map<string, Map<string, unknown>>();
  private values = new Map<string, unknown>();

  namespace(name: string): void {
    this.values = this.namespaces.get(name) ?? new Map<string, unknown>();
    this.namespaces.set(name, this.values);
  }
  get(key: string): Promise<unknown> {
    return this.values.has(key) ? Promise.resolve(this.values.get(key)) : Promise.reject(NOT_FOUND);
  }
  set(key: string, value: unknown): Promise<unknown> {
    this.values.set(key, value);
    return Promise.resolve(value);
  }
  close(): void {
    this.namespaces.clear();
  }
}

const FORMATS = ['typescript', 'tsx', 'javascript', 'jsx'];

function sha1(value: string): string {
  return crypto.createHash('sha1').update(value).digest('hex');
}

/** The hash that jscpd uses by default, through the faster one-shot API where Node has it. */
function md5(value: string): string {
  return crypto.hash ? crypto.hash('md5', value) : crypto.createHash('md5').update(value).digest('hex');
}

function sideOf(root: string, side: RawSide): CloneSide & { digest: string } {
  const file = path.relative(root, side.sourceId).split(path.sep).join('/');
  const fragment = (side.fragment ?? '').replace(/\s+/g, '');
  return { file, start: side.start.line, end: side.end.line, digest: `${file}:${sha1(fragment)}` };
}

function toClone(root: string, raw: RawClone): Clone {
  const sides = [sideOf(root, raw.duplicationA), sideOf(root, raw.duplicationB)];
  sides.sort((x, y) => x.file.localeCompare(y.file) || x.start - y.start);
  const [a, b] = sides;
  const key = sha1([a.digest, b.digest].sort().join('\n'));
  return { key, a: { file: a.file, start: a.start, end: a.end }, b: { file: b.file, start: b.start, end: b.end } };
}

/** Clones found by jscpd across the given files (relative to root). */
export async function findClones(input: GraphInput): Promise<Clone[]> {
  if (input.files.length === 0) return [];
  // jscpd ships ESM-only type declarations next to a CommonJS entry point.
  const jscpd = require('jscpd') as Jscpd;
  const t = input.config.thresholds;
  const raw = await jscpd.detectClones({
    path: input.files.map((file) => path.join(input.root, file)),
    minLines: t.jscpdMinLines,
    minTokens: t.jscpdMinTokens,
    format: FORMATS,
    absolute: true,
    silent: true,
    gitignore: false,
    cache: false,
    reporters: [],
    hashFunction: md5,
  }, new MissStore());
  return raw.map((clone) => toClone(input.root, clone)).sort((x, y) => x.key.localeCompare(y.key));
}

export function cloneTarget(clone: Clone): string {
  const side = (s: CloneSide): string => `${s.file}:${s.start}-${s.end}`;
  return `${side(clone.a)} <-> ${side(clone.b)}`;
}
