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

const LOCAL_USE = `import { local } from 'lib';\nlocal((a: number, b: number, c: string, d: number) => a);\n`;

const WIDER = LOCAL_USE.replace('d: number', 'd: number, e: number');

/** A repository whose package `lib` is linked into node_modules, as package managers do for workspaces. */
function workspaceRepo(): string {
  const repo = createRepo();
  write(repo, '.gitignore', 'node_modules\n');
  write(repo, 'packages/lib/package.json', JSON.stringify({ name: 'lib', types: 'index.ts' }));
  write(repo, 'packages/lib/tsconfig.json', '{}');
  write(repo, 'packages/lib/index.ts', 'export function local(cb: (a: number, b: number, c: string, d: number) => unknown) { return cb; }\n');
  write(repo, 'packages/app/tsconfig.json', '{}');
  write(repo, 'packages/app/a.ts', LOCAL_USE);
  link(repo, 'packages/lib');
  return repo;
}

function link(repo: string, directory: string): void {
  fs.rmSync(path.join(repo, 'node_modules'), { recursive: true, force: true });
  fs.mkdirSync(path.join(repo, 'node_modules'));
  fs.symlinkSync(`../${directory}`, path.join(repo, 'node_modules/lib'), 'dir');
}

test('a workspace package linked into node_modules does not count as an external API', () => {
  const run = runCli(workspaceRepo(), ['--strict']);
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /TOO_MANY_PARAMETERS[\s\S]*packages\/app\/a\.ts :: local/);
});

test('a callback of a linked workspace package that did not change is not reported', () => {
  const repo = workspaceRepo();
  commitAll(repo);
  write(repo, 'other.ts', 'export const x = 1;\n');
  assert.equal(runCli(repo, []).status, 0);

  fs.renameSync(path.join(repo, 'packages/lib'), path.join(repo, 'lib'));
  link(repo, 'lib');
  assert.equal(runCli(repo, []).status, 0);

  write(repo, 'packages/app/a.ts', WIDER);
  assert.match(runCli(repo, []).stderr, /packages\/app\/a\.ts :: local\s+- Metric: 4 -> 5/);
});

test('generated code of a linked workspace package has the same contract in HEAD', () => {
  const repo = workspaceRepo();
  write(repo, '.gitignore', 'node_modules\ngen\n');
  fs.renameSync(path.join(repo, 'packages/lib/index.ts'), path.join(repo, 'packages/lib/gen.ts'));
  fs.mkdirSync(path.join(repo, 'packages/lib/gen'));
  fs.renameSync(path.join(repo, 'packages/lib/gen.ts'), path.join(repo, 'packages/lib/gen/index.ts'));
  write(repo, 'packages/lib/package.json', JSON.stringify({ name: 'lib', types: 'gen/index.ts' }));
  write(repo, 'packages/app/a.ts', LOCAL_USE.replace('d: number', 'd: number, e: number, f: number, g: number'));
  commitAll(repo);
  write(repo, 'packages/app/a.ts', LOCAL_USE.replace('d: number', 'd: number, e: number, f: number, g: number, h: number'));
  assert.match(runCli(repo, []).stderr, /Metric: 3 -> 4/);
});

test('a linked workspace package counts as local when --root is a link too', () => {
  const repo = workspaceRepo();
  commitAll(repo);
  const root = `${repo}-link`;
  fs.symlinkSync(repo, root, 'dir');
  assert.equal(runCli(repo, ['--strict', '--root', root]).status, 1);
  assert.equal(runCli(repo, ['--root', root]).status, 0);

  write(repo, 'packages/app/a.ts', WIDER);
  assert.match(runCli(repo, ['--root', root]).stderr, /Metric: 4 -> 5/);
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

test('an invalid tsconfig of another project is an error too', () => {
  const repo = createRepo();
  write(repo, 'libs/one/tsconfig.json', '{');
  write(repo, 'libs/one/a.ts', 'export const x = 1;\n');
  write(repo, 'libs/two/tsconfig.json', '{}');
  write(repo, 'libs/two/b.ts', 'export const y = 1;\n');
  commitAll(repo);
  write(repo, 'libs/two/b.ts', 'export const y = 2;\n');
  git(repo, 'add', '-A');
  assert.equal(runCli(repo, ['--staged']).status, 2);
});

const HANDLER = 'export function handler(a: number, b: number, c: string, d: number) { return a; }\n';

test('projects with equal options keep their own verdict on a callback', () => {
  const repo = createRepo();
  for (const lib of ['one', 'two']) write(repo, `libs/${lib}/tsconfig.json`, '{}');
  write(repo, 'libs/one/a.ts', HANDLER);
  write(repo, 'libs/one/call.ts', `import { handler } from './a';\nhandler(1, 2, '', 3);\n`);
  write(repo, 'libs/two/use.ts', `import { handler } from '../one/a';\ndeclare const api: any;\napi(handler);\n`);

  const { stderr } = runCli(repo, ['--strict']);
  assert.match(stderr, /TOO_MANY_PARAMETERS/);
  assert.match(stderr, /CALLBACK_CONTRACT_UNRESOLVED/);
});

test('projects with equal options but other global types do not share them', () => {
  const repo = createRepo();
  write(repo, '.gitignore', 'node_modules/\n');
  const slots = { one: '(a: number, b: number, c: string, d: number) => unknown', two: '() => unknown' };
  for (const [lib, slot] of Object.entries(slots)) {
    write(repo, `libs/${lib}/tsconfig.json`, JSON.stringify({ compilerOptions: { types: ['hooks'] } }));
    write(repo, `libs/${lib}/node_modules/hooks/index.d.ts`, `declare function hook(callback: ${slot}): void;\n`);
    write(repo, `libs/${lib}/a.ts`, `${HANDLER}hook(handler);\n`);
  }

  const { stderr } = runCli(repo, ['--strict']);
  assert.match(stderr, /TOO_MANY_PARAMETERS[\s\S]*libs\/two\/a\.ts/);
  assert.doesNotMatch(stderr, /libs\/one\/a\.ts/);
});

test('a direct call in a project file outside of --root or ignored by git counts', () => {
  const repo = createRepo();
  write(repo, '.gitignore', 'node_modules/\ngenerated/\n');
  write(repo, 'node_modules/external/index.d.ts',
    'export declare function external(cb: (a: number, b: number, c: string, d: number) => unknown): void;\n');
  write(repo, 'tsconfig.json', '{}');
  write(repo, 'sub/a.ts', HANDLER);
  write(repo, 'sub/use.ts', `import { external } from 'external';\nimport { handler } from './a';\nexternal(handler);\n`);
  assert.equal(runCli(repo, ['--strict', '--root', 'sub']).status, 0);

  write(repo, 'shared/call.ts', `import { handler } from '../sub/a';\nhandler(1, 2, '', 3);\n`);
  assert.equal(runCli(repo, ['--strict', '--root', 'sub']).status, 1);

  fs.renameSync(path.join(repo, 'shared'), path.join(repo, 'generated'));
  assert.equal(runCli(repo, ['--strict']).status, 1);
});
