import {
  CanActivate,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { isPhoneLoginAvailable } from './login-methods.util';

@Injectable()
export class PhoneLoginAvailableGuard implements CanActivate {
  canActivate(): boolean {
    if (!isPhoneLoginAvailable()) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        code: 'PHONE_LOGIN_UNAVAILABLE',
        message: 'تسجيل الدخول برقم الهاتف غير متاح حالياً.',
      });
    }
    return true;
  }
}
