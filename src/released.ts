import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { clearTypePaths, writeTypePaths } from './typepaths.ts';

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
type Signal = (typeof SIGNALS)[number];

/**
 * Runs `fn` as though nothing were linked or subscribed to: tsc, which reads a file, and everything that reads
 * `ALPO` both see what npm installed. Both are put back afterward, whatever happens. A signal meanwhile goes to
 * `onSignal`; without one, `fn` ends first (what it runs is interrupted too, at a terminal), and the signal then
 * ends this process as it would have.
 */
export async function withReleased<T>(root: string, fn: () => Promise<T>, onSignal?: (signal: Signal) => void): Promise<T> {
  const before = process.env.ALPO;
  let caught: Signal | undefined;
  const listen = onSignal ?? ((signal: Signal) => void (caught ??= signal));
  for (const s of SIGNALS) process.on(s, listen);
  process.env.ALPO = 'npm';
  try {
    clearTypePaths(root);
    return await fn();
  } finally {
    if (before === undefined) delete process.env.ALPO;
    else process.env.ALPO = before;
    try {
      writeTypePaths(root);
    } catch (e) {
      // What `fn` did or threw is the news; this must not stand in for it.
      console.error(`${(e as Error).message}\nalpo: tsc sees npm's copies until \`alpo types\` succeeds`);
    }
    // A signal that came while npm held this thread is only heard once the event loop turns.
    for (let i = 0; i < 2; i++) await new Promise((r) => setImmediate(r));
    for (const s of SIGNALS) process.off(s, listen);
    if (caught) process.kill(process.pid, caught);
  }
}

/** Runs a command against the released libraries; its exit code, or 128 and the number of the signal that ended it. */
export function runReleased(root: string, [command, ...args]: string[]): Promise<number> {
  let child: ReturnType<typeof spawn> | undefined;
  return withReleased(
    root,
    () =>
      new Promise<number>((done, fail) => {
        child = spawn(command, args, { stdio: 'inherit' });
        child.once('error', fail);
        child.once('close', (code, signal) => done(code ?? 128 + constants.signals[signal!]));
      }),
    // A terminal sends Ctrl-C to the command itself, and some tools take a second one as "quit now".
    (signal) => void ((signal === 'SIGINT' && process.stdin.isTTY) || child?.kill(signal)),
  );
}
