import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { LOCAL, readConfig } from '../src/config.ts';
import { joinLib } from '../src/join.ts';
import { subscribe, unsubscribe } from '../src/ops.ts';
import { library, repo, scratch } from './helpers.ts';

function setup() {
  const dir = scratch();
  const lib = join(dir, 'lib');
  const app = join(dir, 'app');
  library(lib);
  repo(app, { 'package.json': { name: 'app', devDependencies: { vite: '*', '@lib/a': '1.0.0' } } });
  return { lib, app };
}

const alpo = (cwd: string, ...args: string[]) =>
  spawnSync(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), ...args], { cwd, encoding: 'utf8' });

test('subscribing records it in .alpo.json, and unsubscribing removes it', () => {
  const { lib, app } = setup();
  joinLib(app, 'lib', { repo: lib });
  subscribe(app, 'lib');
  assert.equal(readConfig(app).libs.lib.subscribe, true);
  assert.equal(existsSync(join(app, LOCAL)), false);
  assert.equal(unsubscribe(app, 'lib'), true);
  assert.equal('subscribe' in readConfig(app).libs.lib, false);
  assert.equal(unsubscribe(app, 'lib'), false);
});

test('only a vite library can be subscribed to', () => {
  const { lib, app } = setup();
  joinLib(app, 'lib', { repo: lib, via: 'file' });
  const before = readConfig(app);
  assert.throws(() => subscribe(app, 'lib'), /needs --via vite/);
  assert.throws(() => joinLib(app, 'lib', { repo: lib, via: 'file', subscribe: true }), /needs --via vite/);
  assert.deepEqual(readConfig(app), before);
});

test('joining again keeps the subscription', () => {
  const { lib, app } = setup();
  joinLib(app, 'lib', { repo: lib, subscribe: true });
  joinLib(app, 'lib', { repo: lib, serve: 'dist' });
  assert.equal(readConfig(app).libs.lib.subscribe, true);
  assert.equal(readConfig(app).libs.lib.serve, 'dist');
});

test('the CLI subscribes, unsubscribes, and explains unlink on a subscription', () => {
  const { lib, app } = setup();
  joinLib(app, 'lib', { repo: lib });
  assert.equal(alpo(app, 'subscribe', 'lib').stdout, 'subscribed to lib\n');
  assert.equal(
    alpo(app, 'unlink', 'lib').stdout,
    'lib is subscribed, not linked: `alpo unsubscribe lib` ends that, and ALPO_LIB=npm turns it off for one run\n',
  );
  assert.equal(alpo(app, 'unsubscribe', 'lib').stdout, 'unsubscribed from lib\n');
  assert.equal(alpo(app, 'unsubscribe', 'lib').stdout, 'lib was not subscribed\n');
});
