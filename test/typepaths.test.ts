import assert from 'node:assert/strict';
import { readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createServer } from 'vite';
import { joinLib, leaveLib } from '../src/join.ts';
import { link, subscribe, unlink, unsubscribe } from '../src/ops.ts';
import { alpo } from '../src/vite.ts';
import { git, run } from '../src/sh.ts';
import { pathsIn } from '../src/tsconfigs.ts';
import { EXTENDS, pathsOf, staleTypes, typePaths } from '../src/typepaths.ts';
import { ownPaths, wireTsconfig } from '../src/wiretypes.ts';
import { put, repo, scratch, stubTools } from './helpers.ts';

// The suite itself may run in CI, where subscriptions are off.
delete process.env.CI;

const TSC = join(import.meta.dirname, '../node_modules/.bin/tsc');

/** A class with a private member: two declarations of it are two incompatible types. */
const PEER = {
  'package.json': { name: 'peer', version: '1.0.0', types: 'index.d.ts' },
  'index.d.ts': 'export declare class P {\n  private x;\n}\n',
};
const under = (dir: string, files: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(files).map(([k, v]) => [`${dir}/${k}`, v]));

/**
 * A checkout whose `@lib/a` exports `./sub`, which npm's copy in the app lacks, and which takes `peer` from
 * its own node_modules; an app importing both, extending alpo's generated config.
 */
function setup() {
  const dir = scratch();
  const lib = join(dir, 'lib');
  const app = join(dir, 'app');
  repo(lib, {
    'package.json': { name: 'lib-root', private: true, workspaces: ['packages/*'] },
    'packages/a/package.json': {
      name: '@lib/a',
      version: '1.1.0',
      exports: {
        '.': { types: './dist/index.d.ts', import: './dist/index.js' },
        './sub': { types: './dist/sub.d.ts', import: './dist/sub.js' },
      },
      peerDependencies: { peer: '*' },
    },
    'packages/a/dist/index.d.ts': 'export declare const a: number;\n',
    'packages/a/dist/sub.d.ts': "import type { P } from 'peer';\nexport declare function take(p: P): void;\n",
    // Another version: tsc merges two copies of one name and version, but not of two versions.
    ...under('node_modules/peer', { ...PEER, 'package.json': { ...PEER['package.json'], version: '1.0.1' } }),
  });
  repo(app, {
    'package.json': { name: 'app', devDependencies: { vite: '*', '@lib/a': '1.0.0', peer: '1.0.0' } },
    'tsconfig.json': '{\n  // the app\'s own settings\n  "compilerOptions": { "strict": true, "module": "esnext", "moduleResolution": "bundler", "noEmit": true },\n  "files": ["main.ts"]\n}\n',
    'main.ts': "import { P } from 'peer';\nimport { take } from '@lib/a/sub';\ntake(new P());\n",
    ...under('node_modules/@lib/a', {
      'package.json': { name: '@lib/a', version: '1.0.0', exports: { '.': { types: './dist/index.d.ts' } } },
      'dist/index.d.ts': 'export declare const a: number;\n',
    }),
    ...under('node_modules/peer', PEER),
    ...under('node_modules/@msb235/alpo', {
      'package.json': { name: '@msb235/alpo', exports: { './tsconfig.json': './dist/tsconfig.json' } },
      'dist/tsconfig.json': '{}\n',
    }),
  });
  joinLib(app, 'lib', { repo: lib, via: 'vite' });
  wireTsconfig(join(app, 'tsconfig.json'));
  return { dir, lib, app, generated: join(app, 'node_modules/@msb235/alpo/dist/tsconfig.json') };
}

const tsc = (app: string) => run(TSC, ['-p', app], app);

test('tsc sees a vite link: its new exports from the checkout, its peers from the app', () => {
  const { app, lib, generated } = setup();
  assert.match(tsc(app).stdout, /TS2307.*'@lib\/a\/sub'/);

  link(app, 'lib', {}, stubTools());
  const paths = JSON.parse(readFileSync(generated, 'utf8')).compilerOptions.paths;
  assert.deepEqual(paths['@lib/a/sub'], [join(lib, 'packages/a/dist/sub.d.ts')]);
  assert.deepEqual(paths.peer, [join(realpathSync(app), 'node_modules/peer/index.d.ts')]);
  const linked = tsc(app);
  assert.ok(linked.ok, linked.stdout);

  // Without the peer sent to the app's copy, the checkout's own copy is a stranger's type.
  const { peer: _, 'peer/*': __, ...withoutPeer } = paths;
  writeFileSync(generated, JSON.stringify({ compilerOptions: { paths: withoutPeer } }));
  assert.match(tsc(app).stdout, /private property/);

  unlink(app, 'lib', stubTools());
  assert.equal(readFileSync(generated, 'utf8'), '{}\n');
  assert.ok(!tsc(app).ok);
});

test('a link made --from another checkout points tsc there, and the env override does not', () => {
  const { app, lib, dir } = setup();
  const tree = join(dir, 'tree');
  git(lib, 'worktree', 'add', '--quiet', tree);
  put(tree, under('node_modules/peer', PEER));
  link(app, 'lib', { from: tree }, stubTools());
  process.env.ALPO_LIB = 'npm';
  try {
    assert.deepEqual(typePaths(app)['@lib/a/sub'], [join(tree, 'packages/a/dist/sub.d.ts')]);
  } finally {
    delete process.env.ALPO_LIB;
  }
});

test('the shared tsconfig extends the generated config last, its comments kept', () => {
  const dir = scratch();
  put(dir, {
    'a.json': '{\n  // keep me\n  "compilerOptions": {}\n}\n',
    'b.json': '{ "extends": "./base.json" }\n',
    'c.json': '{ "extends": ["./x.json"] }\n',
    'd.json': `{ "extends": ["${EXTENDS}", "./x.json"] }\n`,
    'pkg/tsconfig.json': '{ "compilerOptions": { "paths": {} } }\n',
  });
  for (const f of ['a.json', 'b.json', 'c.json', 'd.json']) assert.ok(wireTsconfig(join(dir, f)));
  for (const f of ['a.json', 'b.json', 'd.json']) assert.ok(!wireTsconfig(join(dir, f)));
  assert.equal(readFileSync(join(dir, 'a.json'), 'utf8'), `{\n  "extends": "${EXTENDS}",\n  // keep me\n  "compilerOptions": {}\n}\n`);
  assert.equal(readFileSync(join(dir, 'b.json'), 'utf8'), `{ "extends": ["./base.json", "${EXTENDS}"] }\n`);
  assert.equal(readFileSync(join(dir, 'c.json'), 'utf8'), `{ "extends": ["./x.json", "${EXTENDS}"] }\n`);
  // An older alpo put itself first, where the consumer's own paths beat it.
  assert.equal(readFileSync(join(dir, 'd.json'), 'utf8'), `{ "extends": ["./x.json", "${EXTENDS}"] }\n`);
  assert.deepEqual(ownPaths(dir), ['pkg/tsconfig.json']);
});

/** The `setup` app, its own `paths` in a config its tsconfig extends before alpo's. */
function withOwnPaths() {
  const s = setup();
  put(s.app, {
    'tsconfig.paths.json': {
      compilerOptions: { paths: { '#own/*': ['./src/*'], '@lib/a/sub': ['./stale/sub.d.ts'] } },
    },
    'tsconfig.json':
      '{\n  "extends": ["./tsconfig.paths.json", "@msb235/alpo/tsconfig.json"],\n  "compilerOptions": { "strict": true, "module": "esnext", "moduleResolution": "bundler", "noEmit": true },\n  "files": ["main.ts"],\n}\n',
    'src/own.ts': 'export const own = 1;\n',
    'stale/sub.d.ts': 'export declare function take(p: string): void;\n',
    'main.ts': "import { P } from 'peer';\nimport { take } from '@lib/a/sub';\nimport { own } from '#own/own';\ntake(new P());\nexport { own };\n",
  });
  return s;
}

test('the generated config carries the consumer\'s own paths, absolute, a link winning on the same key', () => {
  const { app, lib, generated } = withOwnPaths();
  const real = realpathSync(app);
  // Unlinked, the consumer's stale entry stands and `take` wants a string.
  assert.match(tsc(app).stdout, /TS2345/);

  link(app, 'lib', {}, stubTools());
  const paths = JSON.parse(readFileSync(generated, 'utf8')).compilerOptions.paths;
  assert.deepEqual(paths['#own/*'], [join(real, 'src/*')]);
  assert.deepEqual(paths['@lib/a/sub'], [join(lib, 'packages/a/dist/sub.d.ts')]);
  const linked = tsc(app);
  assert.ok(linked.ok, linked.stdout);

  // Nothing linked writes nothing, leaving the consumer's paths to the config before alpo's.
  unlink(app, 'lib', stubTools());
  assert.equal(readFileSync(generated, 'utf8'), '{}\n');
  assert.match(tsc(app).stdout, /TS2345/);
});

test('consumer paths follow extends, skip alpo\'s config, and resolve against baseUrl', () => {
  const dir = scratch();
  put(dir, {
    'node_modules/@msb235/alpo/package.json': { name: '@msb235/alpo', exports: { './tsconfig.json': './dist/tsconfig.json' } },
    'node_modules/@msb235/alpo/dist/tsconfig.json': { compilerOptions: { paths: { alpo: ['/linked'] } } },
    'node_modules/@shared/config/tsconfig.json': { compilerOptions: { paths: { fromPkg: ['./pkg/*'] } } },
    // Comments and trailing commas, as tsc allows.
    'configs/base.json': '{\n  /* the base */\n  "compilerOptions": { "baseUrl": "../src", },\n}\n',
    'configs/paths.json': '{ "extends": "./base", "compilerOptions": { "paths": { "a": ["./a.ts"], "b/*": ["b/*", "/abs/b/*"] } } }\n',
    'tsconfig.json': '{ "extends": ["@shared/config/tsconfig.json", "./configs/paths.json", "@msb235/alpo/tsconfig.json"] }\n',
    'plain.json': '{ "extends": "@shared/config/tsconfig.json" }\n',
  });
  const real = realpathSync(dir);
  const skip = join(dir, 'node_modules/@msb235/alpo/dist/tsconfig.json');
  // The later of two configs setting `paths` wins whole; baseUrl comes from another file, against its own dir.
  assert.deepEqual(pathsIn(join(dir, 'tsconfig.json'), skip), {
    a: [join(real, 'src/a.ts')],
    'b/*': [join(real, 'src/b/*'), '/abs/b/*'],
  });
  // No baseUrl: against the directory of the config that set them.
  assert.deepEqual(pathsIn(join(dir, 'plain.json'), skip), {
    fromPkg: [join(real, 'node_modules/@shared/config/pkg/*')],
  });
});

test('a package exporting TypeScript source is its own declarations', () => {
  const dir = scratch();
  put(dir, {
    'package.json': {
      name: 'src-lib',
      private: true,
      exports: { '.': './src/index.ts', './view': './src/view.tsx', './cjs': './src/old.cts' },
    },
  });
  assert.deepEqual(pathsOf('src-lib', dir), {
    'src-lib': [join(dir, 'src/index.ts')],
    'src-lib/view': [join(dir, 'src/view.tsx')],
    'src-lib/cjs': [join(dir, 'src/old.cts')],
  });
});

test("tsc sees a subscribed library's types, and its chain's", () => {
  const { app, lib, dir, generated } = setup();
  const base = join(dir, 'base');
  repo(base, {
    'package.json': { name: '@base/x', types: 'dist/index.d.ts' },
    'dist/index.d.ts': 'export declare const x: 1;\n',
    'src/index.ts': '',
  });
  put(lib, { '.alpo.json': { libs: { base: { packages: ['@base/*'], repo: base, via: 'vite', subscribe: true } } } });
  const manifest = JSON.parse(readFileSync(join(lib, 'packages/a/package.json'), 'utf8'));
  put(lib, { 'packages/a/package.json': { ...manifest, peerDependencies: { peer: '*', '@base/x': '*' } } });
  // npm's copy of base, which a peer would otherwise be sent to.
  put(app, { 'node_modules/@base/x/package.json': { name: '@base/x', types: 'index.d.ts' }, 'node_modules/@base/x/index.d.ts': '' });

  subscribe(app, 'lib');
  const paths = JSON.parse(readFileSync(generated, 'utf8')).compilerOptions.paths;
  assert.deepEqual(paths['@lib/a/sub'], [join(lib, 'packages/a/dist/sub.d.ts')]);
  assert.deepEqual(paths['@base/x'], [join(base, 'dist/index.d.ts')]);
  const r = tsc(app);
  assert.ok(r.ok, r.stdout);
  utimesSync(join(base, 'src/index.ts'), 1, 1);
  assert.deepEqual(staleTypes(app), []);
  utimesSync(join(base, 'src/index.ts'), 4e9, 4e9);
  assert.deepEqual(staleTypes(app), ['@base/x']);

  unsubscribe(app, 'lib');
  assert.equal(readFileSync(generated, 'utf8'), '{}\n');
});

test('CI writes no subscription into the generated config', () => {
  const { app, generated } = setup();
  process.env.CI = 'true';
  try {
    subscribe(app, 'lib');
    assert.equal(readFileSync(generated, 'utf8'), '{}\n');
  } finally {
    delete process.env.CI;
  }
});

test('a server started under ALPO=npm or ALPO_<LIB> leaves the generated config alone', async () => {
  const { app, generated } = setup();
  subscribe(app, 'lib');
  const start = async () => {
    writeFileSync(generated, '{"mark":1}\n');
    await (await createServer({ root: app, configFile: false, logLevel: 'silent', plugins: [alpo()] })).close();
    return readFileSync(generated, 'utf8');
  };
  for (const key of ['ALPO', 'ALPO_LIB']) {
    process.env[key] = 'npm';
    try {
      assert.equal(await start(), '{"mark":1}\n', key);
    } finally {
      delete process.env[key];
    }
  }
  assert.match(await start(), /@lib\/a/);
});

test('alpo types rewrites the generated config and names stale types', () => {
  const { app, lib, generated } = setup();
  subscribe(app, 'lib');
  writeFileSync(generated, '{}\n');
  const types = () => run(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), 'types'], app).stdout;
  assert.equal(types(), 'types are current');
  assert.match(readFileSync(generated, 'utf8'), /@lib\/a/);
  put(lib, { 'packages/a/src/index.ts': '' });
  utimesSync(join(lib, 'packages/a/src/index.ts'), 4e9, 4e9);
  assert.equal(types(), '@lib/a: types are older than its source');
});

test("the repository's own package is never sent to npm's copy", () => {
  const { app, lib } = setup();
  const manifest = JSON.parse(readFileSync(join(lib, 'packages/a/package.json'), 'utf8'));
  put(lib, { 'packages/a/package.json': { ...manifest, peerDependencies: { app: '*', peer: '*' } } });
  put(app, { 'node_modules/app/package.json': { name: 'app', types: 'index.d.ts' }, 'node_modules/app/index.d.ts': '' });
  link(app, 'lib', {}, stubTools());
  const paths = typePaths(app);
  assert.ok(paths.peer);
  assert.equal(paths.app, undefined);
});

test('joining subscribed writes the types, and leaving takes them away', () => {
  const { app, lib, generated } = setup();
  joinLib(app, 'lib', { repo: lib, via: 'vite', subscribe: true });
  assert.match(readFileSync(generated, 'utf8'), /@lib\/a/);
  leaveLib(app, 'lib');
  assert.equal(readFileSync(generated, 'utf8'), '{}\n');
});
