import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, closeSync, existsSync, openSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { test } from 'node:test';
import { readLocal } from '../src/config.ts';
import { joinLib } from '../src/join.ts';
import { bump, link, subscribe } from '../src/ops.ts';
import { commitAll, library, put, repo, scratch, stubTools } from './helpers.ts';

// The suite itself may run in CI, where subscriptions are off.
delete process.env.CI;

const CLI = join(import.meta.dirname, '../src/cli.ts');

/** An app taking `lib`, with alpo's generated config installed. */
function setup() {
  const dir = scratch();
  const lib = join(dir, 'lib');
  const app = join(dir, 'app');
  library(lib);
  put(lib, { 'packages/a/dist/index.d.ts': 'export declare const a: 1;\n' });
  repo(app, {
    'package.json': { name: 'app', devDependencies: { vite: '*', '@lib/a': '1.0.0' } },
    '.gitignore': 'node_modules/\n',
    'node_modules/@msb235/alpo/package.json': { name: '@msb235/alpo' },
    'node_modules/@msb235/alpo/dist/tsconfig.json': '{}\n',
  });
  joinLib(app, 'lib', { repo: lib });
  const generated = () => readFileSync(join(app, 'node_modules/@msb235/alpo/dist/tsconfig.json'), 'utf8');
  return { lib, app, generated };
}

/** Stub tools that note the generated config and `ALPO` as each npm call saw them. */
function watching(generated: () => string, fail: string[] = []) {
  const tools = stubTools(fail);
  const saw: string[][] = [];
  const npm = tools.npm;
  tools.npm = (root, args) => {
    saw.push([args.join(' '), generated(), process.env.ALPO ?? '']);
    return npm(root, args);
  };
  return { tools, saw };
}

test('bump typechecks against the release, not the checkout', async () => {
  const { app, generated } = setup();
  link(app, 'lib', {}, stubTools());
  assert.match(generated(), /@lib\/a/);
  const { tools, saw } = watching(generated);
  await bump(app, 'lib', { version: '1.1.0' }, tools);
  assert.deepEqual(saw, [['install', '{}\n', 'npm'], ['run typecheck --if-present', '{}\n', 'npm']]);
  assert.equal(generated(), '{}\n');
  assert.equal(process.env.ALPO, undefined);
});

test('a failed bump writes the paths back', async () => {
  const { app, generated } = setup();
  subscribe(app, 'lib');
  const before = generated();
  assert.match(before, /@lib\/a/);
  await assert.rejects(bump(app, 'lib', { version: '1.1.0' }, watching(generated, ['run typecheck']).tools), /typecheck failed/);
  assert.equal(generated(), before);
  assert.equal(process.env.ALPO, undefined);
});

test('alpo released empties the paths for the command and restores them after', async () => {
  const { app, generated } = setup();
  subscribe(app, 'lib');
  const before = generated();
  const script = `const { readFileSync } = require('node:fs');
    console.log(readFileSync('node_modules/@msb235/alpo/dist/tsconfig.json', 'utf8').trim(), process.env.ALPO, process.argv.slice(1).join(' '));
    process.exit(3);`;
  const child = spawn(process.execPath, [CLI, 'released', '--', process.execPath, '-e', script, '--', '--flag', 'x'], { cwd: app });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  const [code] = await once(child, 'close');
  assert.equal(out, '{} npm --flag x\n');
  assert.equal(code, 3);
  assert.equal(generated(), before);
});

test('alpo released hands on the descriptors past stderr, and none of its own', async () => {
  const { app } = setup();
  const notes = join(app, 'notes.txt');
  put(app, { 'notes.txt': 'from the file' });
  const reading = openSync(notes, 'r');
  const released = (script: string, ...extra: ('pipe' | number)[]) =>
    spawn(process.execPath, [CLI, 'released', '--', 'sh', '-c', script], { cwd: app, stdio: ['ignore', 'pipe', 'inherit', ...extra] });
  const text = async (stream: Readable) => {
    let out = '';
    for await (const chunk of stream) out += chunk;
    return out;
  };

  const both = released('printf progress >&3; cat <&4', 'pipe', reading);
  const said = Promise.all([text(both.stdio[3] as Readable), text(both.stdout!), once(both, 'close')]);
  closeSync(reading);
  assert.deepEqual(await said, ['progress', 'from the file', [0, null]]);

  const plain = released('for fd in 3 4 5 6 7 8 9; do (: >&$fd) 2>&- || (: <&$fd) 2>&- || printf "$fd "; done');
  assert.equal(await text(plain.stdout!), '3 4 5 6 7 8 9 ');
});

test('interrupting alpo released restores the paths', async () => {
  const { app, generated } = setup();
  subscribe(app, 'lib');
  const before = generated();
  const script = `console.log('ready'); setTimeout(() => {}, 20_000);`;
  const child = spawn(process.execPath, [CLI, 'released', '--', process.execPath, '-e', script], { cwd: app });
  await Promise.race([once(child.stdout, 'data'), once(child, 'close').then(() => assert.fail('it ended before its command ran'))]);
  assert.equal(generated(), '{}\n');
  child.kill('SIGINT');
  const [code] = await once(child, 'close');
  assert.equal(code, 130);
  assert.equal(generated(), before);
});

test('bump drops a link whose checkout is gone, and reports its own result', async () => {
  const { app, lib, generated } = setup();
  link(app, 'lib', { from: lib }, stubTools());
  rmSync(lib, { recursive: true });
  const r = await bump(app, 'lib', { version: '1.1.0' }, stubTools());
  assert.ok(r.commit);
  assert.deepEqual(readLocal(app).links, {});
  assert.equal(generated(), '{}\n');
});

test("a failed bump reports its own failure when the paths can't be written back", async () => {
  const { app, lib } = setup();
  link(app, 'lib', { from: lib }, stubTools());
  rmSync(lib, { recursive: true });
  await assert.rejects(bump(app, 'lib', { version: '1.1.0' }, stubTools(['install'])), /npm install failed/);
});

test('interrupting a bump puts the pins and the paths back, and ends by the signal', async () => {
  const { app, generated } = setup();
  commitAll(app, 'join');
  subscribe(app, 'lib');
  const before = generated();
  const manifest = readFileSync(join(app, 'package.json'), 'utf8');
  // An npm that waits to be interrupted the first time, as Ctrl-C at a terminal interrupts it and alpo both.
  const bin = join(app, '..', 'bin');
  put(bin, { npm: '#!/bin/sh\n[ -e "$0.ran" ] && exit 0\ntouch "$0.ran"\nexec sleep 20\n' });
  chmodSync(join(bin, 'npm'), 0o755);
  const child = spawn(process.execPath, [CLI, 'bump', 'lib', '1.1.0'], {
    cwd: app,
    detached: true,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  });
  const ended = once(child, 'close');
  while (!existsSync(join(bin, 'npm.ran'))) {
    assert.equal(child.exitCode, null, 'it ended before npm ran');
    await new Promise((r) => setTimeout(r, 50));
  }
  await new Promise((r) => setTimeout(r, 200));
  process.kill(-child.pid!, 'SIGINT');
  const [, signal] = await ended;
  assert.equal(signal, 'SIGINT');
  assert.equal(readFileSync(join(app, 'package.json'), 'utf8'), manifest);
  assert.equal(generated(), before);
});
