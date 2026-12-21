import type { INestApplicationContext, Logger } from '@nestjs/common';
import {
  registerShutdownDeadline,
  type ShutdownDeadlineOptions,
} from './shutdown-deadline';

export function setupGracefulShutdown(
  app: Pick<INestApplicationContext, 'enableShutdownHooks'>,
  logger: Logger,
  deadlineOptions: Omit<ShutdownDeadlineOptions, 'logger'> = {},
): () => void {
  app.enableShutdownHooks(['SIGTERM', 'SIGINT']);
  return registerShutdownDeadline({ logger, ...deadlineOptions });
}
