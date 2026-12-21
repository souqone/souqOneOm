import 'reflect-metadata';
import { Injectable, Logger, Module, OnApplicationShutdown } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { setupGracefulShutdown } from '../../src/common/shutdown/graceful-shutdown';

const hang = process.argv.includes('--hang');
const timeoutArg = process.argv.find((arg) => arg.startsWith('--timeout-ms='));
const timeoutMs = timeoutArg ? Number(timeoutArg.slice('--timeout-ms='.length)) : undefined;

@Injectable()
class MarkerShutdownService implements OnApplicationShutdown {
  async onApplicationShutdown(signal?: string): Promise<void> {
    process.stdout.write(`SHUTDOWN_HOOK_RAN:${signal ?? 'none'}\n`);
    if (hang) {
      await new Promise(() => {
        // Intentionally never resolves so the shutdown deadline forces exit(1).
      });
    }
  }
}

@Module({
  providers: [MarkerShutdownService],
})
class FixtureModule {}

async function main(): Promise<void> {
  const logger = new Logger('ShutdownFixture');
  const app = await NestFactory.createApplicationContext(FixtureModule, {
    logger: ['error', 'warn', 'log'],
  });

  setupGracefulShutdown(app, logger, timeoutMs !== undefined ? { timeoutMs } : {});

  // Keep the process alive until SIGTERM/SIGINT arrives.
  setInterval(() => {}, 60_000);
  process.stdout.write('FIXTURE_READY\n');
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.stack ?? err.message : String(err);
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
