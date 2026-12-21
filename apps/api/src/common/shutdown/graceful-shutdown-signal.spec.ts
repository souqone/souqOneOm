import { spawn, type ChildProcess } from 'child_process';
import * as path from 'path';
import { pathToFileURL } from 'url';

const FIXTURE_PATH = path.resolve(
  __dirname,
  '../../../test/fixtures/graceful-shutdown-fixture.ts',
);
const TSX_LOADER_URL = pathToFileURL(require.resolve('tsx')).href;

interface FixtureRun {
  child: ChildProcess;
  output: () => string;
  waitForReady: () => Promise<void>;
  waitForExit: () => Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

function startFixture(args: string[] = []): FixtureRun {
  const child = spawn(process.execPath, ['--import', TSX_LOADER_URL, FIXTURE_PATH, ...args], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: process.env,
  });

  let buffer = '';
  let resolveReady: (() => void) | null = null;
  let rejectReady: ((err: Error) => void) | null = null;

  const readyPromise = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });

  const onData = (chunk: Buffer): void => {
    buffer += chunk.toString('utf8');
    if (resolveReady && buffer.includes('FIXTURE_READY')) {
      const done = resolveReady;
      resolveReady = null;
      rejectReady = null;
      done();
    }
  };

  child.stdout?.on('data', onData);
  child.stderr?.on('data', onData);

  const exitPromise = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolve, reject) => {
      child.once('error', (err) => {
        if (rejectReady) {
          const fail = rejectReady;
          resolveReady = null;
          rejectReady = null;
          fail(err);
        }
        reject(err);
      });
      child.once('close', (code, signal) => {
        if (rejectReady) {
          const fail = rejectReady;
          resolveReady = null;
          rejectReady = null;
          fail(new Error(`Fixture exited before ready (code=${code}, signal=${signal})\n${buffer}`));
        }
        resolve({ code, signal });
      });
    },
  );

  return {
    child,
    output: () => buffer,
    waitForReady: () => readyPromise,
    waitForExit: () => exitPromise,
  };
}

function requestSigterm(child: ChildProcess): void {
  child.send({ type: 'signal', signal: 'SIGTERM' });
}

describe('setupGracefulShutdown (SIGTERM in a child process)', () => {
  const spawned: ChildProcess[] = [];

  afterEach(() => {
    while (spawned.length > 0) {
      const child = spawned.pop();
      if (child && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
    }
  });

  it('runs onApplicationShutdown on SIGTERM and exits within the deadline', async () => {
    const run = startFixture();
    spawned.push(run.child);

    await run.waitForReady();
    const sentAt = Date.now();
    requestSigterm(run.child);

    await run.waitForExit();
    const elapsedMs = Date.now() - sentAt;

    expect(run.output()).toContain('SHUTDOWN_HOOK_RAN:SIGTERM');
    expect(run.output()).not.toContain('Graceful shutdown exceeded');
    expect(elapsedMs).toBeLessThan(10_000);
  }, 20_000);

  it('forces exit(1) and logs the deadline message when a shutdown hook hangs', async () => {
    const run = startFixture(['--hang', '--timeout-ms=500']);
    spawned.push(run.child);

    await run.waitForReady();
    requestSigterm(run.child);

    const { code } = await run.waitForExit();

    expect(run.output()).toContain('SHUTDOWN_HOOK_RAN:SIGTERM');
    expect(run.output()).toContain('Graceful shutdown exceeded 500ms after SIGTERM; forcing exit(1)');
    expect(code).toBe(1);
  }, 20_000);
});
