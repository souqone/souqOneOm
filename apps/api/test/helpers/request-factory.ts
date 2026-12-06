import { ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { DeepPartial } from './mock-factory';

/**
 * Builds a typed Express Request mock from explicit test fields.
 */
export function createMockRequest(overrides: DeepPartial<Request> & Record<string, unknown> = {}): Request {
  return overrides as unknown as Request;
}

/**
 * Builds a minimal NestJS ExecutionContext mock around an HTTP request object.
 */
export function createMockExecutionContext(req: unknown = {}): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => ({}),
      getNext: () => jest.fn(),
    }),
    getHandler: () => (() => undefined),
    getClass: () => class MockController {},
    getArgs: () => [],
    getArgByIndex: () => undefined,
    switchToRpc: () => ({ getData: () => undefined, getContext: () => undefined }),
    switchToWs: () => ({ getClient: () => undefined, getData: () => undefined, getPattern: () => '' }),
    getType: () => 'http',
  } as unknown as ExecutionContext;
}
