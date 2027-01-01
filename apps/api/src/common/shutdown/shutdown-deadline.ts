export const SHUTDOWN_TIMEOUT_MS = 25_000;

export interface ShutdownDeadlineLogger {
  error: (message: string) => void;
}

export interface ShutdownDeadlineOptions {
  timeoutMs?: number;
  logger?: ShutdownDeadlineLogger;
  onTimeout?: () => void;
}

export interface ShutdownDeadlineHandle {
  cancel: () => void;
}

export function startShutdownDeadline(
  signal: string,
  options: ShutdownDeadlineOptions = {},
): ShutdownDeadlineHandle {
  const timeoutMs = options.timeoutMs ?? SHUTDOWN_TIMEOUT_MS;
  const onTimeout = options.onTimeout ?? (() => process.exit(1));

  const timer = setTimeout(() => {
    options.logger?.error(
      `Graceful shutdown exceeded ${timeoutMs}ms after ${signal}; forcing exit(1)`,
    );
    onTimeout();
  }, timeoutMs);

  timer.unref();

  return {
    cancel: () => {
      clearTimeout(timer);
    },
  };
}

export function registerShutdownDeadline(
  options: ShutdownDeadlineOptions = {},
  signals: readonly NodeJS.Signals[] = ['SIGTERM', 'SIGINT'],
): () => void {
  let active: ShutdownDeadlineHandle | null = null;
  const listeners = new Map<NodeJS.Signals, () => void>();

  for (const signal of signals) {
    const handler = () => {
      if (active) return;
      active = startShutdownDeadline(signal, options);
    };
    listeners.set(signal, handler);
    process.once(signal, handler);
  }

  return () => {
    active?.cancel();
    active = null;
    for (const [signal, handler] of listeners) {
      process.removeListener(signal, handler);
    }
    listeners.clear();
  };
}
