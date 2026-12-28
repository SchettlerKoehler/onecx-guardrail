import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { commitAll, createRepo, git, runCli, write } from './helpers';

const PROJECTS = 10;
const HEAP_MB = 512;

/** Declarations of an installed dependency; ten programs that all hold them do not fit into HEAP_MB. */
function largeDeclarations(): string {
  const members = Array.from({ length: 8 }, (_, i) => `  member${i}: { value: string; next?: number };`).join('\n');
  const types = Array.from({ length: 1500 }, (_, i) => `export interface Type${i} {\n${members}\n}`).join('\n');
  return `${types}\nexport declare function external(callback: (a: number, b: number, c: string, d: number) => unknown): void;\n`;
}

function callbackSource(body: string): string {
  return `import { external } from 'external';\nexternal((a: number, b: number, c: string, d: number) => ${body});\n`;
}

test('a repository with node_modules and many tsconfigs is checked within a small heap', () => {
  const repo = createRepo();
  write(repo, '.gitignore', 'node_modules/\n');
  write(repo, 'node_modules/external/index.d.ts', largeDeclarations());
  for (let index = 0; index < PROJECTS; index++) {
    write(repo, `libs/lib${index}/tsconfig.json`, '{}');
    write(repo, `libs/lib${index}/a.ts`, callbackSource('a'));
  }
  commitAll(repo);
  write(repo, 'libs/lib0/a.ts', callbackSource('b'));
  git(repo, 'add', '-A');

  const run = runCli(repo, ['--staged'], { ...process.env, NODE_OPTIONS: `--max-old-space-size=${HEAP_MB}` });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /ONECX-GUARDRAIL PASSED/);
});

test('a workspace package linked into node_modules does not count as an external API', () => {
  const repo = createRepo();
  write(repo, '.gitignore', 'node_modules\n');
  write(repo, 'packages/lib/package.json', JSON.stringify({ name: 'lib', types: 'index.ts' }));
  write(repo, 'packages/lib/tsconfig.json', '{}');
  write(repo, 'packages/lib/index.ts', 'export function local(cb: (a: number, b: number, c: string, d: number) => unknown) { return cb; }\n');
  write(repo, 'packages/app/tsconfig.json', '{}');
  write(repo, 'packages/app/a.ts', `import { local } from 'lib';\nlocal((a: number, b: number, c: string, d: number) => a);\n`);
  fs.mkdirSync(path.join(repo, 'node_modules'));
  fs.symlinkSync('../packages/lib', path.join(repo, 'node_modules/lib'), 'dir');

  const run = runCli(repo, ['--strict']);
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /TOO_MANY_PARAMETERS[\s\S]*packages\/app\/a\.ts :: local/);
});

test('external contracts are found in a file that starts with a byte order mark', () => {
  const repo = createRepo();
  write(repo, 'node_modules/external/index.d.ts', 'export declare function external(cb: (a: number, b: number, c: string, d: number) => unknown): void;\n');
  write(repo, '.gitignore', 'node_modules/\n');
  write(repo, 'a.ts', `\uFEFF${callbackSource('a')}`);

  const run = runCli(repo, ['--strict']);
  assert.equal(run.status, 0, run.stderr);
});

test('a declaration that another project brings in still resolves a callback contract', () => {
  const repo = createRepo();
  write(repo, '.gitignore', 'node_modules/\n');
  write(repo, 'node_modules/setup/index.d.ts',
    'export {};\ndeclare global { function hook(cb: (a: number, b: number, c: string, d: number) => unknown): void; }\n');
  write(repo, 'apps/one/tsconfig.json', '{}');
  write(repo, 'apps/one/a.ts', 'hook((a: number, b: number, c: string, d: number) => a);\n');
  write(repo, 'apps/two/tsconfig.json', '{}');
  write(repo, 'apps/two/setup.ts', `import 'setup';\n`);

  const run = runCli(repo, ['--strict']);
  assert.equal(run.status, 0, run.stderr);
});

test('an invalid tsconfig is an error even when no function is inspected', () => {
  const repo = createRepo();
  write(repo, 'tsconfig.json', JSON.stringify({ extends: './missing.json' }));
  write(repo, 'a.ts', 'export const x = 1;\n');

  const run = runCli(repo, ['--strict']);
  assert.equal(run.status, 2);
  assert.match(run.stderr, /missing\.json/);
});

test('an invalid tsconfig of another project matters only when functions are inspected', () => {
  const repo = createRepo();
  write(repo, 'libs/one/tsconfig.json', '{');
  write(repo, 'libs/one/a.ts', 'export const x = 1;\n');
  write(repo, 'libs/two/tsconfig.json', '{}');
  write(repo, 'libs/two/b.ts', 'export const y = 1;\n');
  commitAll(repo);
  write(repo, 'libs/two/b.ts', 'export const y = 2;\n');
  git(repo, 'add', '-A');
  assert.equal(runCli(repo, ['--staged']).status, 0);

  write(repo, 'libs/two/b.ts', 'export const y = () => 2;\n');
  git(repo, 'add', '-A');
  assert.equal(runCli(repo, ['--staged']).status, 2);
});
