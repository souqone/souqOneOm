import { ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ClientContractGuard } from '../client-contract.guard';
import {
  CLIENT_CONTRACT_HEADER,
  CLIENT_CONTRACT_UPGRADE_MESSAGE,
  DEFAULT_MIN_CLIENT_CONTRACT,
  HTTP_STATUS_UPGRADE_REQUIRED,
  getMinClientContract,
} from '../../config/client-contract.config';
import { REQUIRE_CLIENT_CONTRACT_KEY } from '../../decorators/require-client-contract.decorator';

function mockContext(headers: Record<string, string | undefined>): ExecutionContext {
  return {
    getHandler: () => (() => undefined),
    getClass: () => class DummyController {},
    switchToHttp: () => ({
      getRequest: () => ({ headers }),
    }),
  } as unknown as ExecutionContext;
}

describe('ClientContractGuard & client-contract.config', () => {
  const originalEnv = process.env.MIN_CLIENT_CONTRACT;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.MIN_CLIENT_CONTRACT;
    } else {
      process.env.MIN_CLIENT_CONTRACT = originalEnv;
    }
  });

  it('defaults MIN_CLIENT_CONTRACT to 3', () => {
    delete process.env.MIN_CLIENT_CONTRACT;
    expect(DEFAULT_MIN_CLIENT_CONTRACT).toBe(3);
    expect(getMinClientContract()).toBe(3);
  });

  it('allows ungated routes without X-Client-Contract header', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(false),
    } as unknown as Reflector;
    const guard = new ClientContractGuard(reflector);

    expect(guard.canActivate(mockContext({}))).toBe(true);
  });

  it('returns 426 with the Arabic message when gated route has no header or version < MIN', () => {
    const reflector = {
      getAllAndOverride: jest.fn((key: string) => key === REQUIRE_CLIENT_CONTRACT_KEY),
    } as unknown as Reflector;
    const guard = new ClientContractGuard(reflector);

    for (const headers of [
      {},
      { [CLIENT_CONTRACT_HEADER]: '' },
      { [CLIENT_CONTRACT_HEADER]: '1' },
      { [CLIENT_CONTRACT_HEADER]: '2' },
      { [CLIENT_CONTRACT_HEADER]: 'abc' },
    ]) {
      let caught: unknown;
      try {
        guard.canActivate(mockContext(headers));
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(HttpException);
      const ex = caught as HttpException;
      expect(ex.getStatus()).toBe(HTTP_STATUS_UPGRADE_REQUIRED);
      expect(ex.getResponse()).toMatchObject({
        statusCode: 426,
        code: 'CLIENT_UPGRADE_REQUIRED',
        message: CLIENT_CONTRACT_UPGRADE_MESSAGE,
        minClientContract: 3,
      });
    }
  });

  it('allows gated routes when X-Client-Contract >= MIN_CLIENT_CONTRACT', () => {
    const reflector = {
      getAllAndOverride: jest.fn((key: string) => key === REQUIRE_CLIENT_CONTRACT_KEY),
    } as unknown as Reflector;
    const guard = new ClientContractGuard(reflector);

    expect(guard.canActivate(mockContext({ [CLIENT_CONTRACT_HEADER]: '3' }))).toBe(true);
    expect(guard.canActivate(mockContext({ [CLIENT_CONTRACT_HEADER]: '4' }))).toBe(true);
  });
});
