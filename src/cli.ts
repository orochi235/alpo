#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { basename, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { ALPO, findRoot, readConfig, tildify, VIAS, type Via } from './config.ts';
import { registered } from './home.ts';
import { joinLib, leaveLib, unwiredViteConfigs } from './join.ts';
import { activeSet, envKey } from './active.ts';
import { bump, link, linkPeerMisses, platformOf, Skip, status, subscribe, unlink, unsubscribe } from './ops.ts';
import { runReleased } from './released.ts';
import { depTable, libTable } from './report.ts';
import { check, sweep } from './sweep.ts';
import { EXTENDS, staleTypes, writeTypePaths } from './typepaths.ts';
import { WIRING, wireVite } from './wire.ts';
import { sharedTsconfig } from './tsconfigs.ts';
import { ownPaths, wireTsconfig } from './wiretypes.ts';

const USAGE = `alpo — serve a library from its checkout until a release carries what you need

  alpo join <lib> [--repo <path>] [--packages <glob>]... [--via vite|file|edit|work]
                 [--serve source|dist] [--subscribe]
                          npm takes vite or file, SwiftPM edit, Go work; join picks from the repository
                          --serve source: a vite link serves the checkout's src, not its dist
  alpo leave <lib>
  alpo subscribe <lib>    take it from its checkout in development until unsubscribed; builds and CI use npm
  alpo unsubscribe <lib>
  alpo link <lib> [--for <reason>] [--needs <rev>]... [--from <checkout>]
                          --from serves another checkout (a worktree, say) until unlinked
  alpo unlink <lib>
  alpo bump <lib> [<version>] [--all] [--exact]
                          a range that admits the target, locked to it, is left alone; --exact pins it anyway
  alpo sweep [<lib>]      bump every signed-up repo whose link a release now covers, and each one's
                          subscribed libraries that are behind, together
  alpo ls [--deps]        every signed-up repo: pins, links, and what the latest release covers;
                          --deps gives each package its own row, by manifest
  alpo active [--json]    what development takes from a checkout here, each library's own subscriptions included
  alpo released -- <command>
                          run it against what npm installed, types included, links and subscriptions aside
  alpo types              point tsc at what is linked and subscribed to, and name the packages whose build is old
  alpo check              one line per covered link or outdated subscription in this repo (for a SessionStart hook)
  alpo --version`;

function parse() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        repo: { type: 'string' },
        packages: { type: 'string', multiple: true },
        via: { type: 'string' },
        serve: { type: 'string' },
        subscribe: { type: 'boolean' },
        json: { type: 'boolean' },
        for: { type: 'string' },
        needs: { type: 'string', multiple: true },
        from: { type: 'string' },
        all: { type: 'boolean' },
        deps: { type: 'boolean' },
        exact: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (e) {
    console.error(`alpo: ${(e as Error).message}\n\n${USAGE}`);
    process.exit(1);
  }
}

const { values: flags, positionals } = parse();
const [command, lib, extra] = positionals;

function here(): string {
  const root = findRoot(process.cwd());
  if (!root) throw new Error('this repository has not joined anything: run `alpo join <lib>`');
  return root;
}

async function main() {
  if (flags.version) {
    // From `src/` and from `dist/` alike, the manifest is one directory up.
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return console.log(version);
  }
  if (flags.help || !command) return console.log(USAGE);
  const need = () => {
    if (!lib) throw new Error(`usage: alpo ${command} <lib>`);
    return lib;
  };
  switch (command) {
    case 'join': {
      const root = findRoot(process.cwd()) ?? process.cwd();
      const via = flags.via as Via | undefined;
      if (via && !VIAS.includes(via)) throw new Error(`--via is one of ${VIAS.join(', ')}`);
      if (flags.serve && flags.serve !== 'source' && flags.serve !== 'dist') throw new Error('--serve takes source or dist');
      const serve = flags.serve as 'source' | 'dist' | undefined;
      const entry = joinLib(root, need(), { repo: flags.repo, packages: flags.packages, via, serve, subscribe: flags.subscribe });
      console.log(`${basename(root)} joined ${lib}: ${entry.packages.join(', ')} from ${entry.repo}, via ${entry.via}${entry.serve ? `, serving ${entry.serve}` : ''}${entry.subscribe ? ', subscribed' : ''}`);
      for (const p of platformOf(entry.via).pins(root, entry).filter((p) => !p.range))
        console.log(`  ${p.name} is ${p.spec} in ${p.manifest}: \`alpo bump ${lib}\` moves it onto a release`);
      if (entry.via !== 'vite') return;
      let wired = false;
      for (const { file, m } of unwiredViteConfigs(root)) {
        if (wireVite(file, m)) {
          wired = true;
          console.log(`  wired ${tildify(file)}`);
        } else console.log(`  wire ${tildify(file)} by hand: ${WIRING}`);
      }
      const ts = sharedTsconfig(root);
      if (ts && wireTsconfig(ts)) console.log(`  ${tildify(ts)} extends ${EXTENDS}, so tsc sees links too`);
      for (const f of ownPaths(root))
        console.log(`  ${f} sets its own paths, which hide linked packages from tsc: move them to a config ${ts ? relative(root, ts) : 'the shared tsconfig'} extends before ${EXTENDS}`);
      if (wired) console.log(`  run \`npm install\` to fetch ${ALPO}`);
      return;
    }
    case 'leave':
      leaveLib(here(), need());
      return console.log(`left ${lib}`);
    case 'link': {
      const entry = link(here(), need(), { for: flags.for, needs: flags.needs, from: flags.from });
      const where = entry.from ? ` from ${entry.from}` : '';
      console.log(`linked ${lib}${where}, waiting on ${entry.needs.map((s) => s.slice(0, 9)).join(', ')}`);
      for (const line of linkPeerMisses(here(), need())) console.log(`  ${line}`);
      return;
    }
    case 'unlink': {
      if (unlink(here(), need())) return console.log(`unlinked ${lib}`);
      if (!readConfig(here()).libs[need()].subscribe) return console.log(`${lib} was not linked`);
      return console.log(
        `${lib} is subscribed, not linked: \`alpo unsubscribe ${lib}\` ends that, and ${envKey(need())}=npm turns it off for one run`,
      );
    }
    case 'subscribe':
      subscribe(here(), need());
      return console.log(`subscribed to ${lib}`);
    case 'unsubscribe':
      return console.log(unsubscribe(here(), need()) ? `unsubscribed from ${lib}` : `${lib} was not subscribed`);
    case 'bump': {
      const roots = flags.all
        ? registered().filter((r) => need() in readConfig(r).libs)
        : [here()];
      for (const root of roots) {
        try {
          const r = await bump(root, need(), { version: extra, exact: flags.exact });
          const what = r.changed.map((c) => `${c.name} ${c.from} → ${c.to}`).join(', ') || 'already current';
          console.log(`${basename(root)}: ${what}${r.commit ? ` (${r.commit})` : ''}`);
        } catch (e) {
          if (!(e instanceof Skip) || !flags.all) throw e;
          console.log(`${basename(root)}: skipped: ${e.message}`);
        }
      }
      return;
    }
    case 'sweep':
      if (!(await sweep(lib))) process.exitCode = 1;
      return;
    case 'ls': {
      const all = (await Promise.all(registered().map((r) => status(r, { fetch: true })))).flat();
      if (!all.length) return console.log('nothing has joined yet');
      return console.log(flags.deps ? depTable(all) : libTable(all));
    }
    case 'active': {
      const { links, notes } = activeSet(here(), { subscriptions: true });
      const rows = links.map((a) => ({
        lib: a.lib,
        checkout: a.checkout,
        packages: Object.fromEntries(a.packages),
        subscribed: !!a.subscribed,
        serves: a.sources || a.sourceDirs ? 'source' : 'dist',
      }));
      for (const note of notes) console.error(`alpo: ${note}`);
      if (flags.json) return console.log(JSON.stringify(rows, null, 2));
      for (const r of rows) console.log(`${r.lib}  ${r.serves}  ${tildify(r.checkout)}`);
      return;
    }
    case 'released':
      if (!lib) throw new Error('usage: alpo released -- <command>');
      process.exitCode = await runReleased(here(), positionals.slice(1));
      return;
    case 'types': {
      const root = here();
      writeTypePaths(root);
      const stale = staleTypes(root);
      for (const name of stale) console.log(`${name}: types are older than its source`);
      if (!stale.length) console.log('types are current');
      return;
    }
    case 'check': {
      const root = findRoot(process.cwd());
      if (root) for (const line of await check(root)) console.log(line);
      return;
    }
    default:
      throw new Error(`unknown command ${command}\n\n${USAGE}`);
  }
}

main().catch((e: Error) => {
  console.error(`alpo: ${e.message}`);
  process.exit(1);
});
