import { basename } from 'node:path';
import { registered } from './home.ts';
import { bump, bumpTogether, type BumpResult, realTools, Skip, status } from './ops.ts';
import { behindOf, latestOf } from './report.ts';

/**
 * Bumps and unlinks every signed-up repo whose link a release now covers, and moves each repo's subscribed
 * libraries that are behind, together, leaving them subscribed; false if any bump failed.
 */
export async function sweep(only?: string, tools = realTools, log = console.log): Promise<boolean> {
  let ok = true;
  const move = async (label: string, after: string, go: () => Promise<BumpResult>) => {
    try {
      const r = await go();
      const what = r.changed.map((c) => `${c.name} ${c.to}`).join(', ') || 'nothing to move';
      log(`${label}: bumped ${what}${r.commit ? ` in ${r.commit}` : ''}, ${after}`);
    } catch (e) {
      log(`${label}: ${e instanceof Skip ? 'skipped' : 'failed'}: ${(e as Error).message}`);
      if (!(e instanceof Skip)) ok = false;
    }
  };
  for (const root of registered()) {
    const all = (await status(root, { fetch: true, fresh: true })).filter((s) => !only || s.lib === only);
    const together: string[] = [];
    for (const s of all) {
      const label = `${basename(root)} ${s.lib}`;
      const behind = behindOf(s).length > 0;
      // No version: each package moves to its own latest, which need not match its siblings'.
      if (!s.subscribed) {
        if (s.link && s.covered) await move(label, 'unlinked', () => bump(root, s.lib, {}, tools));
      } else if (s.link && !s.covered) {
        if (behind) log(`${label}: skipped: linked to commits no release has yet`);
      } else if (s.link || behind) together.push(s.lib);
    }
    if (together.length)
      await move(`${basename(root)} ${together.join(', ')}`, 'still subscribed', () => bumpTogether(root, together, {}, tools));
  }
  return ok;
}

/** One line per link in this repo that a release now covers, and per subscription whose pins a release has passed. */
export async function check(root: string): Promise<string[]> {
  return (await status(root, { fetch: true })).flatMap((s) => {
    if (s.link && s.covered)
      return [
        `alpo: ${basename(root)} is linked to ${s.lib}${s.link!.for ? ` for "${s.link!.for}"` : ''}, and ${latestOf(s)} carries what it needs: run \`alpo bump ${s.lib}\``,
      ];
    const [behind] = s.subscribed && !s.link ? behindOf(s) : [];
    return behind ? [`alpo: ${basename(root)} subscribes to ${s.lib} and is behind ${behind.latest}: run \`alpo bump ${s.lib}\``] : [];
  });
}
