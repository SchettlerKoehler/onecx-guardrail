import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commitAll, createRepo, longFunction, runCli, write } from './helpers';

const HANDLER = 'export function handler(a: number, b: number, c: string, d: number) { return a; }\n';

function externalRepo(): string {
  const repo = createRepo();
  write(repo, '.gitignore', 'node_modules/\n');
  write(repo, 'node_modules/external/index.d.ts',
    'export declare function external(callback: (a: number, b: number, c: string, d: number) => unknown): void;\n');
  write(repo, 'tsconfig.json', '{}');
  return repo;
}

test('a clean tree with legacy debt passes, and --strict still reports the debt', () => {
  const repo = createRepo();
  write(repo, 'legacy.ts', longFunction('legacy', 200));
  commitAll(repo);
  assert.match(runCli(repo, []).stdout, /PASSED\] 1 file/);
  assert.match(runCli(repo, ['--strict']).stderr, /FUNCTION_TOO_LONG/);
});

test('an unchanged function is reported when a changed file calls it directly', () => {
  const repo = externalRepo();
  write(repo, 'a.ts', HANDLER);
  write(repo, 'b.ts', `import { external } from 'external';\nimport { handler } from './a';\nexternal(handler);\n`);
  commitAll(repo);
  assert.equal(runCli(repo, []).status, 0);

  write(repo, 'c.ts', `import { handler } from './a';\nhandler(1, 2, '', 3);\n`);
  const run = runCli(repo, []);
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /TOO_MANY_PARAMETERS[\s\S]*a\.ts :: handler/);
});

test('an unchanged file is reported when a changed barrel raises its fan-out', () => {
  const repo = createRepo();
  const names = Array.from({ length: 30 }, (_, i) => `v${i}`);
  for (const name of names) write(repo, `${name}.ts`, `export const ${name} = 1;\n`);
  write(repo, 'barrel.ts', `${names.map((name) => `const ${name} = 1;`).join('\n')}\nexport { ${names.join(', ')} };\n`);
  write(repo, 'user.ts', `import { ${names.join(', ')} } from './barrel';\nexport const all = [${names.join(', ')}];\n`);
  commitAll(repo);

  write(repo, 'barrel.ts', names.map((name) => `export * from './${name}';`).join('\n'));
  const run = runCli(repo, []);
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /user\.ts/);
});

test('an untracked file is checked in a tree without other changes', () => {
  const repo = createRepo();
  write(repo, 'new.ts', longFunction('added', 200));
  assert.equal(runCli(repo, []).status, 1);
});
