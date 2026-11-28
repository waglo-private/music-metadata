import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const filename = fileURLToPath(import.meta.url);

/**
 * Run a self-contained callback in a separate process, killed when the timeout expires.
 * Process isolation also contains heap exhaustion and blocked libuv file operations.
 * Callbacks must import dependencies internally and receive external values as arguments.
 * Their imports resolve from this helper, so pass absolute URLs rather than relative specifiers.
 * Arguments must be JSON-serializable.
 */
export async function runIsolatedRegression<Args extends unknown[]>(
  regression: (...args: Args) => Promise<void>,
  args: Args,
  options: { timeout: number }
): Promise<void> {
  await promisify(execFile)(
    process.execPath,
    [
      ...process.execArgv,
      '--max-old-space-size=512',
      filename,
      '--isolated-regression',
      regression.toString(),
      JSON.stringify(args)
    ],
    { timeout: options.timeout, killSignal: 'SIGKILL' }
  );
}

// This module doubles as the child-process entry point; no test module is loaded here.
if (process.argv[1] === filename && process.argv[2] === '--isolated-regression') {
  const [, , , source, args] = process.argv;
  // Reconstruct only the trusted test callback serialized by runIsolatedRegression.
  const regression = new Function(`return (${source})`)() as (...args: unknown[]) => Promise<void>;
  await regression(...JSON.parse(args));
}
