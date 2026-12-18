import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { clearTypePaths, writeTypePaths } from './typepaths.ts';

/**
 * Runs `fn` as though nothing were linked or subscribed to: tsc, which reads a file, and everything that reads
 * `ALPO` both see what npm installed. Both are put back afterward, whatever happens.
 */
export async function withReleased<T>(root: string, fn: () => Promise<T>): Promise<T> {
  const before = process.env.ALPO;
  process.env.ALPO = 'npm';
  try {
    clearTypePaths(root);
    return await fn();
  } finally {
    if (before === undefined) delete process.env.ALPO;
    else process.env.ALPO = before;
    writeTypePaths(root);
  }
}

/** Runs a command against the released libraries; its exit code, or 128 and the number of the signal that ended it. */
export function runReleased(root: string, [command, ...args]: string[]): Promise<number> {
  return withReleased(root, async () => {
    const child = spawn(command, args, { stdio: 'inherit' });
    // Listening at all keeps this process alive to put the types back. A terminal sends Ctrl-C to the command too.
    const interrupt = () => void (process.stdin.isTTY || child.kill('SIGINT'));
    const terminate = () => void child.kill('SIGTERM');
    process.on('SIGINT', interrupt).on('SIGTERM', terminate);
    try {
      return await new Promise<number>((done, fail) => {
        child.once('error', fail);
        child.once('close', (code, signal) => done(code ?? 128 + constants.signals[signal!]));
      });
    } finally {
      process.off('SIGINT', interrupt).off('SIGTERM', terminate);
    }
  });
}
