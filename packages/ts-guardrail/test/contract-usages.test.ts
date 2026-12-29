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
  'an import alias of a namespace member': {
    'b.ts': `import { external } from 'external';\nimport * as all from './a';\nimport other = all.handler;\nexternal(other);\n`,
  },
  'an exported import alias': {
    'barrel.ts': `import * as all from './a';\nexport import other = all.handler;\n`,
    'b.ts': `import { external } from 'external';\nimport { other } from './barrel';\nexternal(other);\n`,
  },
  'a computed property': {
    'keys.ts': `export const KEY = 'run';\n`,
    'b.ts': `import { external } from 'external';\nimport { handler } from './a';\nimport { KEY as K } from './keys';\n` +
      'const group = { [K]: handler };\nexternal(group.run);\n',
  },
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
  'an import alias of a namespace member': `import * as all from './a';\nimport other = all.handler;\nother(1, 2, '', 3);\n`,
  'a computed property': `import { handler } from './a';\ndeclare const key: 'run';\nconst group = { [key]: handler };\ngroup.run(1, 2, '', 3);\n`,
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

const COMMONJS_EXPORTS: Record<string, string> = {
  'an object': 'module.exports = { handler };',
  'an object with a quoted name': `module.exports = { 'handler': handler };`,
  'an object in a variable': 'const api = { handler: handler };\nmodule.exports = api;',
  'an assigned name': 'exports.handler = handler;',
  'an assigned quoted name': `exports['handler'] = handler;`,
};

for (const [name, text] of Object.entries(COMMONJS_EXPORTS)) {
  test(`a CommonJS export through ${name} is followed to an external API`, () => {
    const use = `const { external } = require('external');\nconst { handler } = require('./a');\nexternal(handler);\n`;
    assert.equal(isExempt({ 'a.js': `function handler(a, b, c, d) { return a; }\n${text}\n`, 'b.js': use }), true);
  });
}

test('a default import that resolves into another root directory is followed to an external API', () => {
  const use = `import { external } from 'external';\nimport anything from './a';\nexternal(anything);\n`;
  const config = JSON.stringify({ compilerOptions: { module: 'commonjs', rootDirs: ['one', 'two'] } });
  assert.equal(isExempt({ 'tsconfig.json': config, 'one/a.ts': `export default function ${SIGNATURE} { return a; }\n`, 'two/b.ts': use }), true);
});

test('a global function of a script is followed into other files', () => {
  const script = `// This file exports nothing.\n${HANDLER.replace('export ', '')}`;
  const use = `import { external } from 'external';\nexternal(handler);\n`;
  assert.equal(isExempt({ 'a.ts': script, 'b.ts': use }), true);
  assert.equal(isExempt({ 'a.ts': script, 'b.ts': use, 'c.ts': `handler(1, 2, '', 3);\n` }), false);
  assert.equal(isExempt({ 'a.ts': script, 'b.ts': use, 'c.ts': `globalThis.handler(1, 2, '', 3);\n` }), false);
});

const PASS = `import { external } from 'external';\nexternal(group.handler);\n`;

test('a member of a global namespace is followed into other blocks of the namespace', () => {
  const files = { 'a.ts': `namespace group { ${HANDLER} }\n`, 'b.ts': PASS };
  assert.equal(isExempt(files), true);
  assert.equal(isExempt({ ...files, 'c.ts': `namespace group { handler(1, 2, '', 3); }\n` }), false);
});

test('a global variable that a script declares inside of a block is followed into other files', () => {
  const script = `${HANDLER.replace('export ', '')}if (Date.now() > 0) { var other = handler; }\n`;
  const files = { 'a.ts': script, 'b.ts': `import { external } from 'external';\nexternal(handler);\n` };
  assert.equal(isExempt(files), true);
  assert.equal(isExempt({ ...files, 'c.ts': `other(1, 2, '', 3);\n` }), false);
});

test('a default import that moduleSuffixes leads to another file is followed', () => {
  const files = {
    'tsconfig.json': JSON.stringify({ compilerOptions: { module: 'commonjs', moduleSuffixes: ['.ios', ''] } }),
    'a.ts': 'export default 1;\n',
    'a.ios.ts': `export default function ${SIGNATURE} { return a; }\n`,
    'b.ts': `import { external } from 'external';\nimport anything from './a';\nexternal(anything);\n`,
  };
  assert.equal(isExempt(files), true);
  assert.equal(isExempt({ ...files, 'c.ts': `import anything from './a';\nanything(1, 2, '', 3);\n` }), false);
});

test('a class method passed by reference is followed to an external API', () => {
  const type = `export class Service { handler${SIGNATURE} { return a; } }\n`;
  const use = `import { external } from 'external';\nimport { Service } from './a';\nexternal(new Service().handler);\n`;
  assert.equal(isExempt({ 'a.ts': type, 'b.ts': use }), true);
});
