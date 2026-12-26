import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { build, createLogger, createServer } from 'vite';
import { joinLib } from '../src/join.ts';
import { link, unlink } from '../src/ops.ts';
import { alpo } from '../src/vite.ts';
import { library, put, repo, scratch, stubTools } from './helpers.ts';

// The suite itself may run in CI, where subscriptions are off.
delete process.env.CI;

test('a linked library resolves from its checkout, and an unlinked one does not', async () => {
  const dir = scratch();
  const lib = join(dir, 'lib');
  const app = join(dir, 'app');
  library(lib);
  // The checkout's own workspace link, which npm install would make.
  put(lib, { 'node_modules/@lib/a/package.json': { name: '@lib/a', exports: { '.': './dist/index.js' } } });
  put(lib, { 'node_modules/@lib/a/dist/index.js': 'export const a = 1;\n' });
  repo(app, { 'package.json': { name: 'app', devDependencies: { vite: '*', '@lib/a': '1.0.0' } } });
  joinLib(app, 'lib', { repo: lib });

  const resolve = async () => {
    const server = await createServer({ root: app, configFile: false, logLevel: 'silent', plugins: [alpo()] });
    try {
      return {
        id: (await server.pluginContainer.resolveId('@lib/a'))?.id,
        exclude: server.config.optimizeDeps.exclude ?? [],
      };
    } finally {
      await server.close();
    }
  };

  link(app, 'lib', {}, stubTools());
  const linked = await resolve();
  assert.ok(linked.id?.startsWith(join(realpathSync(lib), 'node_modules/@lib/a/dist/index.js')), String(linked.id));
  assert.deepEqual([...linked.exclude].sort(), ['@lib/a', '@lib/b']);

  process.env.ALPO_LIB = 'npm';
  assert.deepEqual((await resolve()).exclude, []);
  delete process.env.ALPO_LIB;

  unlink(app, 'lib', stubTools());
  const plain = await resolve();
  assert.deepEqual(plain.exclude, []);
  assert.ok(!plain.id?.startsWith(realpathSync(lib)));
});

test('the dev server restarts when a link changes and reloads once a checkout’s dist settles', async () => {
  const dir = scratch();
  const lib = join(dir, 'lib');
  const app = join(dir, 'app');
  library(lib);
  repo(app, { 'package.json': { name: 'app', devDependencies: { vite: '*', '@lib/a': '1.0.0' } } });
  joinLib(app, 'lib', { repo: lib });
  link(app, 'lib', {}, stubTools());

  const server = await createServer({ root: app, configFile: false, logLevel: 'silent', plugins: [alpo()] });
  const seen: string[] = [];
  server.restart = async () => void seen.push('restart');
  const send = server.hot.send.bind(server.hot);
  server.hot.send = ((payload: { type: string }) => {
    seen.push(payload.type);
    return send(payload as never);
  }) as typeof server.hot.send;
  const until = async (what: string, ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50)))
      if (seen.includes(what)) return;
    assert.fail(`no ${what} within ${ms} ms; saw ${JSON.stringify(seen)}`);
  };
  try {
    // A rebuild writes into dist in a burst; nothing reloads until it goes quiet. The burst also outlasts
    // the watcher's startup, which a loaded machine can take a while over.
    for (let i = 0; i < 6; i++) {
      put(lib, { 'packages/a/dist/index.js': `export const a = ${i};\n` });
      put(lib, { 'packages/a/node_modules/x/dist/index.js': '' });
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.deepEqual(seen, []);
    await until('full-reload', 3000);

    unlink(app, 'lib', stubTools());
    await until('restart', 2000);
  } finally {
    await server.close();
  }
});

test('a source link serves each package\u2019s src in place of its dist, and dist where there is no src', async () => {
  const dir = scratch();
  const lib = join(dir, 'lib');
  const app = join(dir, 'app');
  repo(lib, {
    'package.json': { name: 'lib-root', private: true, workspaces: ['packages/*'] },
    'packages/a/package.json': {
      name: '@lib/a',
      exports: { '.': './dist/index.js', './gpu': { types: './dist/gpu.d.ts', default: './dist/gpu.js' } },
    },
    'packages/a/dist/index.js': 'export const a = 1;\n',
    'packages/a/dist/gpu.js': 'export const gpu = 1;\n',
    'packages/a/src/index.ts': 'export const a: number = 1;\n',
    'packages/a/src/gpu.tsx': 'export const gpu = 1;\n',
    'packages/b/package.json': { name: '@lib/b', exports: { '.': './dist/index.js' } },
    'packages/b/dist/index.js': 'export const b = 1;\n',
  });
  // The workspace links npm install makes.
  mkdirSync(join(lib, 'node_modules/@lib'), { recursive: true });
  for (const p of ['a', 'b']) symlinkSync(join(lib, 'packages', p), join(lib, 'node_modules/@lib', p));
  repo(app, { 'package.json': { name: 'app', devDependencies: { vite: '*', '@lib/a': '1.0.0', '@lib/b': '1.0.0' } } });
  joinLib(app, 'lib', { repo: lib, serve: 'source' });
  link(app, 'lib', {}, stubTools());

  const server = await createServer({ root: app, configFile: false, logLevel: 'silent', plugins: [alpo()] });
  try {
    const id = async (spec: string) => (await server.pluginContainer.resolveId(spec))?.id;
    const real = realpathSync(lib);
    assert.equal(await id('@lib/a'), join(real, 'packages/a/src/index.ts'));
    assert.equal(await id('@lib/a/gpu'), join(real, 'packages/a/src/gpu.tsx'));
    assert.equal(await id('@lib/b'), join(real, 'packages/b/dist/index.js'));
  } finally {
    await server.close();
  }
});

test('join refuses --serve source for a file link', () => {
  const dir = scratch();
  const lib = join(dir, 'lib');
  library(lib);
  const app = join(dir, 'app');
  repo(app, { 'package.json': { name: 'app', dependencies: { '@lib/a': '1.0.0' } } });
  assert.throws(() => joinLib(app, 'lib', { repo: lib, via: 'file', serve: 'source' }), /needs --via vite/);
});

test('servers sharing one plugin, as vitest projects do, leave no watch holding the process open', () => {
  const dir = scratch();
  const lib = join(dir, 'lib');
  const app = join(dir, 'app');
  library(lib);
  repo(app, { 'package.json': { name: 'app', devDependencies: { vite: '*', '@lib/a': '1.0.0' } } });
  joinLib(app, 'lib', { repo: lib });
  link(app, 'lib', {}, stubTools());

  const script = `
    import { createServer } from 'vite';
    import { alpo } from ${JSON.stringify(join(import.meta.dirname, '../src/vite.ts'))};
    const plugin = alpo();
    const make = () => createServer({ root: ${JSON.stringify(app)}, configFile: false, logLevel: 'silent',
      server: { middlewareMode: true }, plugins: [plugin] });
    const servers = [await make(), await make()];
    for (const s of servers) await s.close();
  `;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: join(import.meta.dirname, '..'), timeout: 15_000 });
  assert.equal(run.signal, null, `the process was still alive after 15 s: ${run.stderr}`);
  assert.equal(run.status, 0, String(run.stderr));
});

test('the dev server warns of each peer range a linked package declares that the app misses', async () => {
  const dir = scratch();
  const lib = join(dir, 'lib');
  const app = join(dir, 'app');
  repo(lib, { 'package.json': { name: '@lib/a', version: '1.0.0', peerDependencies: { blits: '^1.11.0' } } });
  repo(app, {
    'package.json': { name: 'app', devDependencies: { vite: '*', '@lib/a': '1.0.0' } },
    'node_modules/blits/package.json': { name: 'blits', version: '1.8.2' },
  });
  joinLib(app, 'lib', { repo: lib, via: 'vite' });
  link(app, 'lib', {}, stubTools());
  const warned: string[] = [];
  const logger = createLogger('silent');
  logger.warn = (msg) => void warned.push(msg);
  const server = await createServer({ root: app, configFile: false, customLogger: logger, plugins: [alpo()] });
  await server.close();
  assert.deepEqual(warned, ['alpo: @lib/a wants blits ^1.11.0, and the app has 1.8.2']);
});

test('a linked package the app dedupes still resolves from the checkout', async () => {
  const dir = scratch();
  const lib = join(dir, 'lib');
  const app = join(dir, 'app');
  library(lib);
  put(lib, { 'node_modules/@lib/a/package.json': { name: '@lib/a', exports: { '.': './dist/index.js' } } });
  put(lib, { 'node_modules/@lib/a/dist/index.js': 'export const a = 1;\n' });
  repo(app, {
    'package.json': { name: 'app', devDependencies: { vite: '*', '@lib/a': '1.0.0' } },
    'node_modules/@lib/a/package.json': { name: '@lib/a', exports: { '.': './dist/index.js' } },
    'node_modules/@lib/a/dist/index.js': 'export const a = 0;\n',
  });
  joinLib(app, 'lib', { repo: lib, via: 'vite' });
  link(app, 'lib', {}, stubTools());
  const server = await createServer({
    root: app,
    configFile: false,
    logLevel: 'silent',
    resolve: { dedupe: ['@lib/a', 'react'] },
    plugins: [alpo()],
  });
  try {
    const id = (await server.pluginContainer.resolveId('@lib/a', join(app, 'main.js')))?.id;
    assert.ok(id?.startsWith(realpathSync(lib)), String(id));
    assert.ok(server.config.resolve.dedupe.includes('react'));
  } finally {
    await server.close();
  }
});

const lib = (repoPath: string, packages: string[]) => ({ packages, repo: repoPath, via: 'vite', subscribe: true });

/** An app subscribed to `lib`, which is subscribed to `base`: source only, nothing built or installed. */
function subscribed() {
  const dir = scratch();
  const at = (path: string) => join(realpathSync(dir), path);
  repo(at('base'), {
    'package.json': { name: '@base/x', exports: { '.': './dist/index.js' } },
    'src/index.ts': 'export const x = 1;\n',
  });
  repo(at('lib'), {
    'package.json': { name: 'lib-root', private: true, workspaces: ['packages/*'] },
    'packages/a/package.json': { name: '@lib/a', exports: { '.': './dist/index.js', './style.css': './dist/style.css' } },
    'packages/a/src/index.ts': "export { x } from '@base/x';\nexport const a = 'local';\n",
    '.alpo.json': { libs: { base: lib('../base', ['@base/*']) } },
  });
  mkdirSync(at('lib/node_modules/@lib'), { recursive: true });
  symlinkSync(at('lib/packages/a'), at('lib/node_modules/@lib/a'));
  repo(at('app'), { 'package.json': { name: '@app/x', exports: { '.': './own.js' } }, 'own.js': '', '.alpo.json': { libs: { lib: lib('../lib', ['@lib/*']) } } });
  return at;
}

/** Runs `fn` against a dev server for `root`, and returns what the server warned of and logged. */
async function serving(root: string, fn: (id: (spec: string, importer?: string) => Promise<string | undefined>) => Promise<void>) {
  const said: string[] = [];
  const logger = createLogger('silent');
  logger.warn = logger.info = (msg) => void said.push(msg);
  const server = await createServer({ root, configFile: false, customLogger: logger, plugins: [alpo()] });
  try {
    await fn(async (spec, importer) => (await server.pluginContainer.resolveId(spec, importer))?.id);
  } finally {
    await server.close();
  }
  return said;
}

test('a subscription serves source with no build, down the chain', async () => {
  const at = subscribed();
  await serving(at('app'), async (id) => {
    assert.equal(await id('@lib/a', at('app/main.js')), at('lib/packages/a/src/index.ts'));
    assert.equal(await id('@base/x', at('lib/packages/a/src/index.ts')), at('base/src/index.ts'));
  });
});

test('an import with a query keeps it', async () => {
  const at = subscribed();
  put(at('lib'), { 'packages/a/dist/style.css': '' });
  await serving(at('app'), async (id) => {
    assert.equal(await id('@lib/a/style.css?inline'), at('lib/packages/a/dist/style.css?inline'));
    assert.equal(await id('@lib/a?raw'), at('lib/packages/a/src/index.ts?raw'));
  });
});

test("a library that takes the app's own package gets the app's copy", async () => {
  const at = subscribed();
  put(at('lib'), { 'node_modules/@app/x/package.json': { name: '@app/x', main: 'npm.js' }, 'node_modules/@app/x/npm.js': '' });
  await serving(at('app'), async (id) => {
    assert.equal(await id('@app/x', at('lib/packages/a/src/index.ts')), at('app/own.js'));
  });
});

test('the dev server says when a subscribed library\u2019s build is stale', async () => {
  const at = subscribed();
  const said = await serving(at('app'), async () => {});
  assert.ok(said.includes("alpo: lib's build is older than its source, so tsc sees old types: @lib/a"), said.join('\n'));
  put(at('lib'), { 'packages/a/package.json': { name: '@lib/a', exports: { '.': './dist/index.js', './b': './dist/b.js' } } });
  const dist = await serving(at('app'), async () => {});
  assert.ok(dist.includes('alpo: lib is served from dist: no source for @lib/a/b'), dist.join('\n'));
  assert.ok(dist.includes("alpo: lib's build is older than its source, so this serves an old build: @lib/a"), dist.join('\n'));
});

test('the dev server names the package to build for a stylesheet that only a build makes', async () => {
  const at = subscribed();
  const line = "alpo: lib has no build of @lib/a/style.css, so npm's copy is served: build @lib/a";
  put(at('app'), {
    'node_modules/@lib/a/package.json': { name: '@lib/a', exports: { './style.css': './style.css' } },
    'node_modules/@lib/a/style.css': '',
  });
  const said = await serving(at('app'), async (id) => {
    assert.equal(await id('@lib/a/style.css', at('app/main.js')), at('app/node_modules/@lib/a/style.css'));
  });
  assert.ok(said.includes(line), said.join('\n'));
  put(at('lib'), { 'packages/a/dist/style.css': '' });
  const built = await serving(at('app'), async () => {});
  assert.deepEqual(built.filter((s) => s.includes('no build')), []);
});

test('a production build ignores a subscription, and warns of a link', async () => {
  const at = subscribed();
  put(at('lib'), { 'packages/a/dist/index.js': "export const a = 'local';\n" });
  put(at('app'), {
    'main.js': "import { a } from '@lib/a';\nconsole.log(a);\n",
    'node_modules/@lib/a/package.json': { name: '@lib/a', exports: { '.': './index.js' } },
    'node_modules/@lib/a/index.js': "export const a = 'npm';\n",
  });
  const bundle = async () => {
    const warned: string[] = [];
    const logger = createLogger('silent');
    logger.warn = (msg) => void warned.push(msg);
    const out = await build({
      root: at('app'),
      configFile: false,
      customLogger: logger,
      plugins: [alpo()],
      build: { write: false, minify: false, rollupOptions: { input: at('app/main.js') } },
    });
    const { output } = out as unknown as { output: Array<{ code: string }> };
    return { code: output[0].code, warned };
  };
  const released = await bundle();
  assert.match(released.code, /"npm"|'npm'/);
  assert.deepEqual(released.warned, []);
  link(at('app'), 'lib', {}, stubTools());
  const local = await bundle();
  assert.match(local.code, /"local"|'local'/);
  assert.deepEqual(local.warned, [`alpo: this build takes lib from ${at('lib')}, not npm`]);
});

test("a library gets the app's own package from its source or its build, never npm's copy", async () => {
  const at = subscribed();
  put(at('lib'), { 'node_modules/@app/x/package.json': { name: '@app/x', main: 'npm.js' }, 'node_modules/@app/x/npm.js': '' });
  put(at('app'), { 'package.json': { name: '@app/x', exports: { '.': './dist/index.js' } }, 'dist/index.js': '' });
  const from = at('lib/packages/a/src/index.ts');
  await serving(at('app'), async (id) => assert.equal(await id('@app/x', from), at('app/dist/index.js')));
  put(at('app'), { 'src/index.ts': '' });
  await serving(at('app'), async (id) => assert.equal(await id('@app/x', from), at('app/src/index.ts')));
});

test("a library's source resolves its own tsconfig's aliases, and nobody else's does", async () => {
  const at = subscribed();
  put(at('lib'), {
    'tsconfig.json': { compilerOptions: { paths: { 'core/*': ['./packages/a/src/core/*'] } } },
    'packages/a/src/core/scene.ts': '',
  });
  await serving(at('app'), async (id) => {
    assert.equal(await id('core/scene', at('lib/packages/a/src/index.ts')), at('lib/packages/a/src/core/scene.ts'));
    assert.equal(await id('core/scene', at('app/main.js')), undefined);
  });
});

test("a running server serves an export its library gains, and restarts for a package it gains", async () => {
  const at = subscribed();
  const from = at('lib/packages/a/src/index.ts');
  const server = await createServer({ root: at('app'), configFile: false, logLevel: 'silent', plugins: [alpo()] });
  let restarts = 0;
  server.restart = async () => void restarts++;
  const id = async (spec: string) => (await server.pluginContainer.resolveId(spec, from))?.id;
  try {
    await assert.rejects(id('@lib/a/internal'));
    put(at('lib'), {
      'packages/a/src/internal.ts': '',
      'packages/a/package.json': { name: '@lib/a', exports: { '.': './dist/index.js', './internal': './dist/internal.js' } },
    });
    assert.equal(await id('@lib/a/internal'), at('lib/packages/a/src/internal.ts'));
    await id('@lib/nowhere');
    assert.equal(restarts, 0);
    put(at('lib'), { 'packages/b/package.json': { name: '@lib/b', exports: { '.': './dist/index.js' } }, 'packages/b/src/index.ts': '' });
    await Promise.all([id('@lib/b'), id('@lib/b')]);
    assert.equal(restarts, 1);
  } finally {
    await server.close();
  }
});
