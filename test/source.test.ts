import assert from 'node:assert/strict';
import { realpathSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { isStale, sourcesOf } from '../src/source.ts';
import { packagesIn } from '../src/workspaces.ts';
import { put, scratch } from './helpers.ts';

/** A checkout of `@lib/a`, never built, with the given exports and files. */
function checkout(exports: unknown, files: Record<string, unknown> = {}) {
  const lib = join(scratch(), 'lib');
  put(lib, {
    'package.json': { name: 'lib-root', private: true, workspaces: ['packages/*'] },
    'packages/a/package.json': { name: '@lib/a', version: '1.0.0', exports },
    'packages/a/src/index.ts': 'export const a = 1;\n',
    ...files,
  });
  return { lib, at: (path: string) => join(realpathSync(lib), path), sources: () => sourcesOf(lib, packagesIn(lib)) };
}

test("an export is found through the checkout's paths, then by the dist-to-src rule", () => {
  const { at, sources } = checkout(
    { '.': { types: './dist/index.d.ts', import: './dist/index.js' }, './math': { import: { default: './dist/math.js' } } },
    {
      'packages/a/src/shims/math.ts': '',
      'tsconfig.base.json': { compilerOptions: { paths: { '@lib/a/math': ['./packages/a/src/shims/math.ts'] } } },
    },
  );
  const s = sources();
  assert.equal(s.find('@lib/a/math'), at('packages/a/src/shims/math.ts'));
  assert.equal(s.find('@lib/a'), at('packages/a/src/index.ts'));
  assert.equal(s.find('@lib/a/nope'), undefined);
  assert.deepEqual(s.missing, []);
});

test('a wildcard export finds its source', () => {
  const { at, sources } = checkout(
    { './components/*': './dist/components/*/index.js', './testing/*': './dist/testing/*.js' },
    {
      'packages/a/src/components/Badge/index.tsx': '',
      'packages/a/src/helpers/fake.ts': '',
      'tsconfig.json': { compilerOptions: { paths: { '@lib/a/testing/*': ['./packages/a/src/helpers/*'] } } },
    },
  );
  const s = sources();
  assert.equal(s.find('@lib/a/components/Badge'), at('packages/a/src/components/Badge/index.tsx'));
  assert.equal(s.find('@lib/a/testing/fake'), at('packages/a/src/helpers/fake.ts'));
  assert.deepEqual(s.missing, []);
});

test('a stylesheet comes from dist and is not missing', () => {
  const { sources } = checkout({ '.': './dist/index.js', './style.css': './dist/style.css', './package.json': './package.json' });
  assert.equal(sources().find('@lib/a/style.css'), undefined);
  assert.deepEqual(sources().missing, []);
});

test('an export only a build makes is unbuilt until it is there', () => {
  const dir = scratch();
  const p = join(dir, 'p');
  put(p, {
    'package.json': { name: 'p', exports: { '.': './dist/index.js', './old': './dist/old.js', './a.css': './dist/a.css', './b.css': './b.css', './*.css': './dist/*.css' } },
    'src/index.ts': '',
    'b.css': '',
  });
  const packages = new Map([['p', p]]);
  assert.deepEqual(sourcesOf(p, packages, ['p/old']).unbuilt, ['p/old', 'p/a.css']);
  put(p, { 'dist/a.css': '', 'dist/old.js': '' });
  assert.deepEqual(sourcesOf(p, packages, ['p/old']).unbuilt, []);
});

test('an export with no source is missing unless the library exempts it', () => {
  const { lib, sources } = checkout({ '.': './dist/index.js', './standalone': './dist/standalone/sign.js', './parts/*': './dist/parts/*.js' });
  assert.deepEqual(sources().missing, ['@lib/a/standalone', '@lib/a/parts/*']);
  put(lib, { '.alpo.json': { libs: {}, dist: ['@lib/a/standalone', '@lib/a/parts/*'] } });
  assert.deepEqual(sources().missing, []);
});

test('a paths target in dist is not source', () => {
  const { lib, sources } = checkout(
    { './math': './dist/math.js' },
    {
      'packages/a/dist/math.js': '',
      'packages/a/types/math.d.ts': '',
      'tsconfig.json': { compilerOptions: { paths: { '@lib/a/math': ['./packages/a/dist/math.js', './packages/a/types/math.d.ts'] } } },
    },
  );
  assert.ok(lib);
  assert.equal(sources().find('@lib/a/math'), undefined);
  assert.deepEqual(sources().missing, ['@lib/a/math']);
});

test('a package with no exports is served by its main, and a private one without any is passed over', () => {
  const { lib, at } = checkout({ '.': './dist/index.js' });
  put(lib, {
    'packages/b/package.json': { name: '@lib/b', main: 'dist/index.js' },
    'packages/b/src/index.ts': '',
    'packages/app/package.json': { name: '@lib/app', private: true, main: 'dist/none.js' },
  });
  const s = sourcesOf(lib, packagesIn(lib));
  assert.equal(s.find('@lib/b'), at('packages/b/src/index.ts'));
  assert.deepEqual(s.missing, []);
});

test('a package is stale when its source is newer than its build', () => {
  const { lib } = checkout({ '.': './dist/index.js' }, { 'packages/a/dist/index.js': '', 'packages/b/src/index.ts': '', 'packages/c/dist/index.js': '' });
  const pkg = join(lib, 'packages/a');
  const at = (file: string, s: number) => utimesSync(join(pkg, file), s, s);
  at('src/index.ts', 1000);
  at('dist/index.js', 2000);
  assert.equal(isStale(pkg), false);
  at('src/index.ts', 3000);
  assert.equal(isStale(pkg), true);
  assert.equal(isStale(join(lib, 'packages/b')), true);
  assert.equal(isStale(join(lib, 'packages/c')), false);
});

test('an alias naming a directory finds the index in it, after a file of that name', () => {
  const { at, sources } = checkout(
    { '.': './dist/index.js' },
    {
      'packages/a/src/core/caps/index.ts': '',
      'packages/a/src/core/hand/index.ts': '',
      'packages/a/src/core/hand.tsx': '',
      'tsconfig.json': { compilerOptions: { paths: { 'core/*': ['./packages/a/src/core/*'] } } },
    },
  );
  assert.equal(sources().alias('core/caps'), at('packages/a/src/core/caps/index.ts'));
  assert.equal(sources().alias('core/hand'), at('packages/a/src/core/hand.tsx'));
});

test('an export or path added after the sources were read is found, and a manifest caught half written changes nothing', () => {
  const { lib, at, sources } = checkout({ '.': './dist/index.js' }, { 'packages/a/src/internal.ts': '', 'packages/a/src/core/scene.ts': '' });
  put(lib, { 'tsconfig.base.json': { compilerOptions: {} }, 'tsconfig.json': { extends: './tsconfig.base.json' } });
  const s = sources();
  assert.equal(s.find('@lib/a/internal'), undefined);
  put(lib, { 'packages/a/package.json': { name: '@lib/a', exports: { '.': './dist/index.js', './internal': './dist/internal.js' } } });
  assert.equal(s.find('@lib/a/internal'), at('packages/a/src/internal.ts'));
  put(lib, { 'packages/a/package.json': '{ "name": "@lib/a", "exp' });
  assert.equal(s.find('@lib/a/internal'), at('packages/a/src/internal.ts'));
  put(lib, { 'packages/a/package.json': { name: '@lib/a', exports: { '.': './dist/index.js' } } });
  assert.equal(s.find('@lib/a/internal'), undefined);
  put(lib, { 'tsconfig.base.json': { compilerOptions: { paths: { 'core/*': ['./packages/a/src/core/*'] } } } });
  assert.equal(s.alias('core/scene'), at('packages/a/src/core/scene.ts'));
});
