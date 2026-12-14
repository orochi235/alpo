import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXTENDS } from './typepaths.ts';
import { unsearched } from './workspaces.ts';

/**
 * Puts alpo's generated config last in the shared tsconfig's `extends`, where its `paths` (the consumer's own
 * plus the links') win over the ones before it; it sets nothing else. Edits the text, comments and all, and
 * moves an entry an older alpo put first; false when the config already extends it last.
 */
export function wireTsconfig(file: string): boolean {
  const text = readFileSync(file, 'utf8');
  const quoted = JSON.stringify(EXTENDS);
  let next: string;
  const list = /("extends"\s*:\s*\[)([^\]]*)(\])/.exec(text);
  if (list) {
    const entries = list[2].split(',').map((e) => e.trim()).filter(Boolean);
    if (entries.at(-1) === quoted) return false;
    const inner = [...entries.filter((e) => e !== quoted), quoted].join(', ');
    next = text.replace(list[0], `${list[1]}${inner}${list[3]}`);
  } else if (text.includes(quoted)) return false;
  else if (/"extends"\s*:\s*"/.test(text)) next = text.replace(/("extends"\s*:\s*)("[^"]*")/, `$1[$2, ${quoted}]`);
  else {
    const indent = /\n([ \t]+)"/.exec(text)?.[1] ?? '  ';
    next = text.replace('{', `{\n${indent}"extends": ${quoted},`);
  }
  writeFileSync(file, next);
  return true;
}

/**
 * Tsconfigs under the root that set `paths` of their own. A config's own options beat everything it extends,
 * so these replace the generated ones wholesale. alpo's one generated config carries the shared tsconfig's
 * paths, so theirs belong in a config the shared one extends before alpo's, wherever the config setting them sits.
 */
export function ownPaths(root: string): string[] {
  return globSync('**/tsconfig*.json', { cwd: root, exclude: unsearched })
    .filter((f) => /"paths"\s*:/.test(readFileSync(join(root, f), 'utf8')))
    .sort();
}
