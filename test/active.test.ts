import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { activeLinks, activeSet, peersOf } from '../src/active.ts';
import { git, run } from '../src/sh.ts';
import { commitAll, put, repo, scratch } from './helpers.ts';

// The suite itself may run in CI, where subscriptions are off.
delete process.env.CI;

const lib = (repoPath: string, packages: string[], more: object = {}) => ({ packages, repo: repoPath, via: 'vite', subscribe: true, ...more });

/** An app taking `mid`, which takes `base`: each a one-package checkout with source and no build. */
function setup() {
  const dir = scratch();
  const at = (name: string) => join(dir, name);
  const one = (name: string, libs: object, more: object = {}) =>
    repo(at(name), {
      'package.json': { name: `@${name}/x`, version: '1.0.0', exports: { '.': './dist/index.js' }, ...more },
      'src/index.ts': '',
      '.alpo.json': { libs },
    });
  one('base', {});
  one('mid', { base: lib('../base', ['@base/*']) }, { peerDependencies: { '@base/x': '*', react: '*' } });
  repo(at('app'), { 'package.json': { name: 'app' }, '.alpo.json': { libs: { mid: lib('../mid', ['@mid/*']) } } });
  const libs = (root: string) => activeSet(at(root), { subscriptions: true }).links.map((l) => l.lib);
  return { at, one, libs, set: (root = 'app') => activeSet(at(root), { subscriptions: true }) };
}

function withEnv(env: Record<string, string>, fn: () => void) {
  Object.assign(process.env, env);
  try {
    fn();
  } finally {
    for (const k of Object.keys(env)) delete process.env[k];
  }
}

const linked = (from?: string) => ({ '.alpo.local.json': { links: { mid: { needs: [], since: '', ...(from ? { from } : {}) } } } });

test('with no options, a subscription is not in force', () => {
  const { at } = setup();
  assert.deepEqual(activeLinks(at('app')), []);
});

test('a subscription follows the chain', () => {
  const { at, set } = setup();
  const { links, notes } = set();
  assert.deepEqual(links.map((l) => [l.lib, l.checkout, l.subscribed]), [['mid', at('mid'), true], ['base', at('base'), true]]);
  assert.equal(links[1].sources?.find('@base/x'), realpathSync(at('base/src/index.ts')));
  assert.deepEqual(notes, []);
});

test('a link to an unsubscribed library brings no chain', () => {
  const { at, set } = setup();
  put(at('app'), { '.alpo.json': { libs: { mid: lib('../mid', ['@mid/*'], { subscribe: undefined }) } }, ...linked() });
  const { links } = set();
  assert.deepEqual(links.map((l) => [l.lib, l.subscribed, l.sources]), [['mid', undefined, undefined]]);
});

test('a loop ends, and the repository is never its own library', () => {
  const { at, libs, set } = setup();
  put(at('base'), { '.alpo.json': { libs: { mid: lib('../mid', ['@mid/*']) } } });
  commitAll(at('mid'), 'all');
  assert.deepEqual(libs('app'), ['mid', 'base']);
  assert.deepEqual(libs('mid'), ['base']);
  assert.ok(git(at('mid'), 'worktree', 'add', '--quiet', '--detach', at('mid-wt')).ok);
  assert.deepEqual(libs('mid-wt'), ['base']);
  assert.deepEqual([...set('mid-wt').own], [['@mid/x', at('mid-wt')]]);
});

test('the same checkout reached twice combines its packages, and a different one is reported', () => {
  const { at, one, set } = setup();
  put(at('base'), {
    'package.json': { name: 'base-root', private: true, workspaces: ['packages/*'] },
    'packages/x/package.json': { name: '@base/x' },
    'packages/y/package.json': { name: '@base/y' },
  });
  const libs = (path: string) => ({ '.alpo.json': { libs: { mid: lib('../mid', ['@mid/*']), base: lib(path, ['@base/x']) } } });
  put(at('app'), libs('../base'));
  const same = set();
  assert.deepEqual(same.links.map((l) => [l.lib, [...l.packages.keys()]]), [['mid', ['@mid/x']], ['base', ['@base/x', '@base/y']]]);
  assert.deepEqual(same.notes, []);

  one('other', {}, { name: '@base/x' });
  put(at('app'), libs('../other'));
  const differs = set();
  assert.deepEqual(differs.links.map((l) => l.checkout), [at('mid'), at('other')]);
  assert.deepEqual(differs.notes, [`base: using ${at('other')}, not ${at('base')}, which mid names`]);
});

test('a missing checkout is a note for a subscription and an error for a link', () => {
  const { at, set } = setup();
  put(at('app'), { '.alpo.json': { libs: { mid: lib('../gone', ['@mid/*']) } } });
  assert.deepEqual(set(), { links: [], own: new Map([['app', at('app')]]), notes: [`mid: no checkout at ${at('gone')}, using npm's copy`] });
  put(at('app'), linked());
  assert.throws(() => set(), /mid is linked but .*gone does not exist/);
});

test('CI and ALPO=npm turn subscriptions off', () => {
  const { at, libs } = setup();
  withEnv({ CI: 'true' }, () => assert.deepEqual(libs('app'), []));
  withEnv({ CI: 'false' }, () => assert.deepEqual(libs('app'), ['mid', 'base']));
  withEnv({ ALPO: 'npm' }, () => assert.deepEqual(libs('app'), []));
  withEnv({ ALPO_MID: 'npm' }, () => assert.deepEqual(libs('app'), []));
  withEnv({ ALPO_BASE: 'npm' }, () => assert.deepEqual(libs('app'), ['mid']));
  put(at('app'), linked());
  withEnv({ CI: 'true' }, () => assert.deepEqual(libs('app'), ['mid']));
  withEnv({ ALPO: 'npm' }, () => assert.deepEqual(libs('app'), []));
});

test('a link on a subscribed library changes its checkout and still serves source', () => {
  const { at, one, set } = setup();
  one('mid2', {}, { name: '@mid/x' });
  put(at('app'), linked(at('mid2')));
  const [l, ...rest] = set().links;
  assert.equal(l.checkout, at('mid2'));
  assert.equal(l.sources?.find('@mid/x'), realpathSync(at('mid2/src/index.ts')));
  assert.deepEqual(rest, []);
  withEnv({ ALPO_MID: at('mid') }, () => assert.deepEqual(set().links.map((x) => x.checkout), [at('mid'), at('base')]));
});

test('a library with an export that has no source is served from dist whole', () => {
  const { at, set } = setup();
  put(at('base'), { 'package.json': { name: '@base/x', exports: { '.': './dist/index.js', './b': './dist/b.js', './c': './dist/c.js' } } });
  const { links, notes } = set();
  assert.equal(links[1].sources, undefined);
  assert.deepEqual(notes, ['base is served from dist: no source for @base/x/b, @base/x/c']);
  put(at('mid'), { '.alpo.json': { libs: { base: lib('../base', ['@base/*'], { serve: 'dist' }) } } });
  assert.equal(set().links[1].sources, undefined);
  assert.deepEqual(set().notes, []);
});

test('a malformed .alpo.json down the chain is a note, not a crash', () => {
  const { at, set } = setup();
  put(at('mid'), { '.alpo.json': '{ "libs": ' });
  const { links, notes } = set();
  assert.deepEqual(links.map((l) => [l.lib, !!l.sources]), [['mid', true]]);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /^mid: cannot read .*mid\/\.alpo\.json, so its own subscriptions are not followed: /);
});

test("a linked library's peer that is itself linked is not a peer", () => {
  const { set } = setup();
  assert.deepEqual(peersOf(set().links), ['react']);
});

test('alpo active --json prints the set', () => {
  const { at } = setup();
  const cli = (...args: string[]) => run(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), 'active', ...args], at('app'));
  put(at('base'), { 'package.json': { name: '@base/x', exports: { './b': './dist/b.js' } } });
  // A child's working directory is its real path, and the paths it prints start there.
  const real = (name: string) => join(realpathSync(at('app')), '..', name);
  assert.deepEqual(JSON.parse(cli('--json').stdout), [
    { lib: 'mid', checkout: real('mid'), packages: { '@mid/x': real('mid') }, subscribed: true, serves: 'source' },
    { lib: 'base', checkout: real('base'), packages: { '@base/x': real('base') }, subscribed: true, serves: 'dist' },
  ]);
  assert.equal(cli().stdout, `mid  source  ${real('mid')}\nbase  dist  ${real('base')}`);
});

test('a checkout broken in any way down the chain is a note, not a crash', () => {
  const { at, set } = setup();
  const libs = () => set().links.map((l) => [l.lib, !!l.sources]);
  for (const broken of ['null', '{ "libs": { "base": null } }', '{ "libs": { "base": { "via": "vite", "subscribe": true } } }']) {
    put(at('mid'), { '.alpo.json': broken });
    assert.deepEqual(libs(), [['mid', true]], broken);
    assert.match(set().notes.join(), /^mid: cannot read .*so its own subscriptions are not followed/, broken);
  }
  put(at('mid'), { '.alpo.json': '{ "libs": {} }', 'tsconfig.json': '{ "compilerOptions": ' });
  assert.deepEqual(libs(), [['mid', false]]);
  assert.match(set().notes.join(), /^mid is served from dist: .*tsconfig\.json/);
  put(at('mid'), { 'package.json': '{ "name": ' });
  assert.deepEqual(libs(), []);
  assert.match(set().notes.join(), /^mid: cannot read its packages, using npm's copy: /);
});
