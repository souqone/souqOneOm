import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  CURRENT_TERMS_VERSION,
  isEnforceTermsGateEnabled,
} from '../config/terms.config';
import type { JwtPayload } from '../auth/auth.types';

@Injectable()
export class TermsAcceptedGuard implements CanActivate {
  constructor(@Optional() private readonly prisma?: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!isEnforceTermsGateEnabled()) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{ user?: JwtPayload }>();
    const userId = request?.user?.sub;
    if (!userId || !this.prisma) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'TERMS_NOT_ACCEPTED',
        message: 'يجب الموافقة على أحدث نسخة من الشروط والأحكام للمتابعة',
      });
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { termsVersion: true },
    });

    if (!user || user.termsVersion !== CURRENT_TERMS_VERSION) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'TERMS_NOT_ACCEPTED',
        message: 'يجب الموافقة على أحدث نسخة من الشروط والأحكام للمتابعة',
      });
    }

    return true;
  }
}
