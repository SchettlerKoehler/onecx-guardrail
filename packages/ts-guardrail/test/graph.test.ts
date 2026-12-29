import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadDefaults } from '../src/config';
import { clonesOf, cyclesOf } from '../src/graph';
import { createRepo, write } from './helpers';

test('an error in a worker rejects with its message', async () => {
  const input = { root: createRepo(), files: ['missing.ts'], config: loadDefaults() };
  await assert.rejects(clonesOf(input), /missing\.ts/);
});

test('cycles are found in a worker', async () => {
  const root = createRepo();
  write(root, 'a.ts', `import { b } from './b';\nexport const a = () => b;\n`);
  write(root, 'b.ts', `import { a } from './a';\nexport const b = () => a;\n`);
  assert.deepEqual(await cyclesOf({ root, files: ['a.ts', 'b.ts'], config: loadDefaults() }), [['a.ts', 'b.ts']]);
});
