import { basename } from 'node:path';
import type { Status } from './ops.ts';
import { pinState } from './pins.ts';

/** The latest release of the library, read from the first of its packages npm answered for. */
export const latestOf = (s: Status): string | undefined => s.pins.find((p) => p.latest)?.latest;

/** The pins a newer release would move. */
export const behindOf = (s: Status) => s.pins.filter((p) => pinState(p.range, p.latest, p.locked) === 'behind');

/** Where a library stands, and for a subscription, what development has that the installed release lacks. */
export function libState(s: Status): string {
  const { commits = 0, dirty = false } = s.unreleased ?? {};
  const installed = [...new Set(s.pins.map((p) => p.locked))];
  const past = installed.length === 1 ? installed[0] : 'the installed versions';
  return [
    releaseState(s),
    ...(commits ? [`${commits} commit${commits === 1 ? '' : 's'} past ${past}`] : []),
    ...(dirty ? ['uncommitted edits'] : []),
  ].join('; ');
}

function releaseState(s: Status): string {
  const latest = latestOf(s);
  if (s.link) {
    if (s.covered) return `covered by ${latest}`;
    const notes = [`latest ${latest ?? '?'}`];
    if (s.offTrunk?.length) notes.push(`${s.offTrunk.map((c) => c.slice(0, 9)).join(', ')} not on origin's trunk: unpushed, or squashed away`);
    if (s.fetchError) notes.push('tag fetch failed');
    return `waiting (${notes.join('; ')})`;
  }
  const behind = behindOf(s);
  if (behind.length) {
    const targets = new Set(behind.map((p) => p.latest));
    return targets.size === 1
      ? `behind ${[...targets][0]}`
      : `behind: ${[...new Set(behind.map((p) => `${p.name} ${p.latest}`))].join(', ')}`;
  }
  const states = s.pins.map((p) => pinState(p.range, p.latest, p.locked));
  if (states.includes('?')) return 'latest unknown';
  if (states.length && states.every((st) => st === '-')) return 'unpinned';
  return s.pins.length ? 'current' : '-';
}

/** Columns padded to their widest cell; the columns named in `right` align right. */
export function table(rows: string[][], right: number[] = []): string {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  return rows
    .map((r) => r.map((c, i) => (right.includes(i) ? c.padStart(widths[i]) : c.padEnd(widths[i]))).join('  ').trimEnd())
    .join('\n');
}

/** One row per repository and library. */
export function libTable(all: Status[]): string {
  const rows = all.map((s) => [
    basename(s.root),
    s.lib,
    s.config.via,
    [...new Set(s.pins.map((p) => p.spec))].join(', ') || '-',
    s.link ? `linked${s.link.for ? `: ${s.link.for}` : ''}${s.subscribed ? ' (subscribed)' : ''}` : s.subscribed ? 'subscribed' : '-',
    libState(s),
  ]);
  return table([['repo', 'lib', 'via', 'pin', 'link', 'state'], ...rows], [3]);
}

/** One row per dependency on a library, by manifest, so each package's own pin shows. */
export function depTable(all: Status[]): string {
  const rows = all.flatMap((s) =>
    s.pins.length
      ? s.pins.map((p) => [
          basename(s.root),
          p.name,
          p.manifest,
          p.spec,
          p.latest ?? '?',
          s.link ? (s.covered ? 'linked, covered' : 'linked, waiting') : pinState(p.range, p.latest, p.locked),
        ])
      : [[basename(s.root), s.lib, '-', '-', '-', '-']],
  );
  return table([['repo', 'package', 'in', 'pin', 'latest', 'state'], ...rows], [3, 4]);
}
