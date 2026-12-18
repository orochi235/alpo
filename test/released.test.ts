import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { joinLib } from '../src/join.ts';
import { bump, link, subscribe } from '../src/ops.ts';
import { library, put, repo, scratch, stubTools } from './helpers.ts';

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
