import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Logger,
  NestInterceptor,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';
import { catchError, Observable, throwError } from 'rxjs';
import { CLIENT_CONTRACT_HEADER } from '../config/client-contract.config';

export type SaveSection = 'cars' | 'buses' | 'equipment' | 'operators' | 'parts' | 'services' | 'uploads';

interface ErrorBody {
  code?: unknown;
  fieldErrors?: { field: string }[];
}

/**
 * Writes one line for every publish, save or photo request that fails, so a form that stops working
 * for users shows up in the logs. It names the route, the status, the error code and the fields at
 * fault, and never what the user typed.
 */
class FailedSaveLogInterceptor implements NestInterceptor {
  private readonly logger = new Logger('FailedSave');

  constructor(private readonly section: SaveSection) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    return next.handle().pipe(
      catchError((error: unknown) => {
        this.logger.warn(JSON.stringify(this.describe(request, error)));
        return throwError(() => error);
      }),
    );
  }

  private describe(request: Request, error: unknown) {
    const isHttp = error instanceof HttpException;
    const response = isHttp ? error.getResponse() : undefined;
    const body: ErrorBody = typeof response === 'object' ? (response as ErrorBody) : {};
    return {
      section: this.section,
      route: `${request.method} ${(request.route as { path?: string } | undefined)?.path ?? ''}`,
      status: isHttp ? error.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR,
      code: typeof body.code === 'string' ? body.code : null,
      fields: body.fieldErrors?.map(({ field }) => field) ?? [],
      requestId: request.headers['x-railway-request-id'] ?? null,
      clientContract: request.headers[CLIENT_CONTRACT_HEADER] ?? null,
      userAgent: request.headers['user-agent'] ?? null,
    };
  }
}

export const LogFailedSaves = (section: SaveSection) =>
  UseInterceptors(new FailedSaveLogInterceptor(section));
