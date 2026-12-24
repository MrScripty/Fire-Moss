import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { APP_ORIGIN } from './ports';

/** Long enough to build the program where nothing is built yet. */
export const BUILD_MS = 15 * 60_000;

const run = promisify(execFile);

/** Builds a program of the keeper's crate and returns where it is. */
export async function build(...which: string[]): Promise<string> {
  const { stdout } = await run(
    'cargo',
    ['build', '--locked', '-p', 'fire-moss-keeper', ...which, '--message-format=json'],
    { cwd: resolve('..'), maxBuffer: 256 * 1024 * 1024 },
  );
  for (const line of stdout.split('\n').reverse()) {
    if (!line.startsWith('{')) continue;
    const { executable } = JSON.parse(line) as { executable?: string | null };
    if (executable) return executable;
  }
  throw new Error('Cargo did not say where the program is');
}

/** The real program, with a folder and a port of its own. */
export class Keeper {
  address = '';
  #process: ChildProcess | undefined;

  private constructor(
    readonly program: string,
    readonly folder: string,
    readonly options: string[],
  ) {}

  static async start(program: string, ...options: string[]): Promise<Keeper> {
    const folder = await mkdtemp(join(tmpdir(), 'fire-moss-keeper-'));
    const keeper = new Keeper(program, folder, options);
    await keeper.run();
    return keeper;
  }

  /** Runs in an empty home, so that nothing of this computer's is used. */
  #environment() {
    return {
      ...process.env,
      ...{ HOME: this.folder, XDG_CONFIG_HOME: this.folder, XDG_DATA_HOME: this.folder },
    };
  }

  async run(): Promise<void> {
    const options = ['run', '--headless', '--port', '0', '--allow-origin', APP_ORIGIN];
    const started = spawn(this.program, [...options, ...this.options], {
      env: this.#environment(),
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    this.#process = started;
    this.address = await new Promise((resolve, reject) => {
      createInterface(started.stdout).on('line', (line) => {
        const found = /^Ready at (\S+)/.exec(line);
        if (found) resolve(found[1]!);
      });
      started.on('exit', () => reject(new Error('The keeper did not start')));
    });
  }

  /** Runs a command, as in a terminal. */
  async command(...options: string[]): Promise<string> {
    const { stdout } = await run(this.program, options, { env: this.#environment() });
    return stdout.trim();
  }

  async stop(): Promise<void> {
    const running = this.#process;
    if (!running || running.exitCode !== null) return;
    const gone = new Promise((resolve) => running.once('exit', resolve));
    running.kill('SIGTERM');
    await gone;
  }

  async remove(): Promise<void> {
    await this.stop();
    await rm(this.folder, { recursive: true, force: true });
  }
}
