import {
  CanActivate,
  ExecutionContext,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  CLIENT_CONTRACT_HEADER,
  CLIENT_CONTRACT_UPGRADE_MESSAGE,
  HTTP_STATUS_UPGRADE_REQUIRED,
  getMinClientContract,
  readClientContract,
} from '../config/client-contract.config';
import { REQUIRE_CLIENT_CONTRACT_KEY } from '../decorators/require-client-contract.decorator';

@Injectable()
export class ClientContractGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<boolean>(
      REQUIRE_CLIENT_CONTRACT_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!required) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{
      headers?: Record<string, string | string[] | undefined>;
    }>();
    const contract = readClientContract(request?.headers?.[CLIENT_CONTRACT_HEADER]);
    const minContract = getMinClientContract();

    if (contract === null || contract < minContract) {
      throw new HttpException(
        {
          statusCode: HTTP_STATUS_UPGRADE_REQUIRED,
          code: 'CLIENT_UPGRADE_REQUIRED',
          message: CLIENT_CONTRACT_UPGRADE_MESSAGE,
          minClientContract: minContract,
        },
        HTTP_STATUS_UPGRADE_REQUIRED,
      );
    }

    return true;
  }
}
