import {
  SHUTDOWN_TIMEOUT_MS,
  registerShutdownDeadline,
  startShutdownDeadline,
} from './shutdown-deadline';

describe('shutdown-deadline', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('exits with code 1 and logs an error when shutdown exceeds the deadline', () => {
    const onTimeout = jest.fn();
    const logger = { error: jest.fn() };

    const handle = startShutdownDeadline('SIGTERM', {
      timeoutMs: 25_000,
      logger,
      onTimeout,
    });

    jest.advanceTimersByTime(24_999);
    expect(onTimeout).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledTimes(1);

    handle.cancel();
  });

  it('does not exit when shutdown finishes before the deadline', () => {
    const onTimeout = jest.fn();
    const logger = { error: jest.fn() };

    const handle = startShutdownDeadline('SIGTERM', {
      timeoutMs: SHUTDOWN_TIMEOUT_MS,
      logger,
      onTimeout,
    });

    jest.advanceTimersByTime(5_000);
    handle.cancel();

    jest.advanceTimersByTime(SHUTDOWN_TIMEOUT_MS);
    expect(onTimeout).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('registers and unregisters signal listeners cleanly', () => {
    const onTimeout = jest.fn();
    const before = process.listenerCount('SIGTERM');
    const dispose = registerShutdownDeadline({ timeoutMs: 1_000, onTimeout }, ['SIGTERM']);

    expect(process.listenerCount('SIGTERM')).toBe(before + 1);
    dispose();
    expect(process.listenerCount('SIGTERM')).toBe(before);
  });
});
