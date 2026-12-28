import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRepo, runCli, write } from './helpers';

const SIGNATURE = '(a: number, b: number, c: string, d: number)';
const CONTRACT = 'export declare function external(callback: (a: number, b: number, c: string, d: number) => unknown): void;\n' +
  'export declare function options(value: { run: (a: number, b: number, c: string, d: number) => unknown }): void;\n';

/** Whether `handler`, with one parameter too many, is exempt because an external API imposes them. */
function isExempt(files: Record<string, string>): boolean {
  const repo = createRepo();
  write(repo, '.gitignore', 'node_modules/\n');
  write(repo, 'node_modules/external/index.d.ts', CONTRACT);
  write(repo, 'tsconfig.json', JSON.stringify({ compilerOptions: { allowJs: true, esModuleInterop: true, module: 'commonjs' } }));
  for (const [file, text] of Object.entries(files)) write(repo, file, text);
  const run = runCli(repo, ['--strict']);
  assert.notEqual(run.status, 2, run.stderr);
  if (run.status === 1) assert.match(run.stderr, /TOO_MANY_PARAMETERS/);
  return run.status === 0;
}

const HANDLER = `export function handler${SIGNATURE} { return a; }\n`;

const EXTERNAL_USES: Record<string, Record<string, string>> = {
  'a renamed import': { 'b.ts': `import { external } from 'external';\nimport { handler as other } from './a';\nexternal(other);\n` },
  'a namespace import': { 'b.ts': `import { external } from 'external';\nimport * as all from './a';\nexternal(all.handler);\n` },
  'a renamed re-export': {
    'barrel.ts': `export { handler as other } from './a';\n`,
    'b.ts': `import { external } from 'external';\nimport { other } from './barrel';\nexternal(other);\n`,
  },
  'a star re-export': {
    'barrel.ts': `export * from './a';\n`,
    'b.ts': `import { external } from 'external';\nimport { handler } from './barrel';\nexternal(handler);\n`,
  },
  'a namespace re-export': {
    'barrel.ts': `export * as group from './a';\n`,
    'b.ts': `import { external } from 'external';\nimport { group } from './barrel';\nexternal(group.handler);\n`,
  },
  'a default re-export': {
    'barrel.ts': `export { handler as default } from './a';\n`,
    'b.ts': `import { external } from 'external';\nimport anything from './barrel';\nexternal(anything);\n`,
  },
  'a variable': { 'b.ts': `import { external } from 'external';\nimport { handler } from './a';\nconst other = handler;\nexternal(other);\n` },
  'an object property': {
    'b.ts': `import { external } from 'external';\nimport { handler } from './a';\nconst group = { other: handler };\nexternal(group.other);\n`,
  },
  'a member of an options object': { 'b.ts': `import { options } from 'external';\nimport { handler } from './a';\noptions({ run: handler });\n` },
  'parentheses': { 'b.ts': `import { external } from 'external';\nimport { handler } from './a';\nexternal((handler));\n` },
};

for (const [name, files] of Object.entries(EXTERNAL_USES)) {
  test(`a callback that reaches an external API through ${name} is exempt`, () => {
    assert.equal(isExempt({ 'a.ts': HANDLER, ...files }), true);
  });
}

const DIRECT_CALLS: Record<string, string> = {
  'a plain call': `import { handler } from './a';\nhandler(1, 2, '', 3);\n`,
  'a renamed import': `import { handler as other } from './a';\nother(1, 2, '', 3);\n`,
  'a namespace import': `import * as all from './a';\nall.handler(1, 2, '', 3);\n`,
  'a variable': `import { handler } from './a';\nconst other = handler;\nother(1, 2, '', 3);\n`,
  'apply': `import { handler } from './a';\nhandler.apply(undefined, [1, 2, '', 3]);\n`,
  'a bound copy': `import { handler } from './a';\nconst bound = handler.bind(undefined);\nbound(1, 2, '', 3);\n`,
};

for (const [name, text] of Object.entries(DIRECT_CALLS)) {
  test(`a callback of an external API that is also called through ${name} is checked`, () => {
    const use = `import { external } from 'external';\nimport { handler } from './a';\nexternal(handler);\n`;
    assert.equal(isExempt({ 'a.ts': HANDLER, 'use.ts': use }), true);
    assert.equal(isExempt({ 'a.ts': HANDLER, 'use.ts': use, 'call.ts': text }), false);
  });
}

test('an anonymous default export is followed to an external API', () => {
  const use = `import { external } from 'external';\nimport anything from './a';\nexternal(anything);\n`;
  assert.equal(isExempt({ 'a.ts': `export default function ${SIGNATURE} { return a; }\n`, 'b.ts': use }), true);
});

test('a CommonJS export is followed to an external API', () => {
  const use = `const { external } = require('external');\nconst { handler } = require('./a');\nexternal(handler);\n`;
  assert.equal(isExempt({ 'a.js': 'function handler(a, b, c, d) { return a; }\nmodule.exports = { handler };\n', 'b.js': use }), true);
});

test('a global function of a script is followed into other files', () => {
  const use = `import { external } from 'external';\nexternal(handler);\n`;
  assert.equal(isExempt({ 'a.ts': HANDLER.replace('export ', ''), 'b.ts': use }), true);
});

test('a class method passed by reference is followed to an external API', () => {
  const type = `export class Service { handler${SIGNATURE} { return a; } }\n`;
  const use = `import { external } from 'external';\nimport { Service } from './a';\nexternal(new Service().handler);\n`;
  assert.equal(isExempt({ 'a.ts': type, 'b.ts': use }), true);
});
