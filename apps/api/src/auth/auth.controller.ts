import { Body, Controller, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { SignupDto } from './dto/signup.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { GoogleAuthDto } from './dto/google-auth.dto';
import { AppleAuthDto } from './dto/apple-auth.dto';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { ChangeEmailDto } from './dto/change-email.dto';
import { VerificationGuard } from './verification.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ExposePhone } from '../common/decorators/expose-phone.decorator';
import type { JwtPayload } from './auth.types';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @ExposePhone()
  @Post(['signup', 'register'])
  signup(@Body() dto: SignupDto, @Req() req: Request) {
    return this.authService.signup(dto, req.ip);
  }

  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @ExposePhone()
  @Post('login')
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.login(dto, req.ip, req.headers['user-agent']);
  }

  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @ExposePhone()
  @Post('google')
  googleAuth(@Body() dto: GoogleAuthDto, @Req() req: Request) {
    return this.authService.googleAuth(dto, req.ip, req.headers['user-agent']);
  }

  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @ExposePhone()
  @Post('apple')
  appleAuth(@Body() dto: AppleAuthDto, @Req() req: Request) {
    return this.authService.appleAuth(dto, req.ip, req.headers['user-agent']);
  }

  @Throttle({ default: { ttl: 60000, limit: 20 } })
  @ExposePhone()
  @Post('refresh')
  refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refresh(dto.refreshToken);
  }

  @Throttle({ default: { ttl: 60000, limit: 20 } })
  @Post('logout')
  logout(@Body() dto: RefreshTokenDto) {
    return this.authService.logout(dto.refreshToken);
  }

  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @UseGuards(VerificationGuard)
  @HttpCode(HttpStatus.OK)
  @Post('verify-email')
  verifyEmail(@Body() dto: VerifyEmailDto, @CurrentUser() user: JwtPayload) {
    return this.authService.verifyEmail(user.sub, dto.code);
  }

  @Throttle({ default: { ttl: 60000, limit: 3 } })
  @UseGuards(VerificationGuard)
  @Post('resend-verification')
  resendVerification(@CurrentUser() user: JwtPayload) {
    return this.authService.resendVerification(user.sub);
  }

  @Throttle({ default: { ttl: 60000, limit: 3 } })
  @UseGuards(VerificationGuard)
  @HttpCode(HttpStatus.OK)
  @Post('change-email')
  changeEmail(@Body() dto: ChangeEmailDto, @CurrentUser() user: JwtPayload) {
    return this.authService.changeVerificationEmail(user.sub, dto.email);
  }

  @Throttle({ default: { ttl: 60000, limit: 3 } })
  @Post('forgot-password')
  forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: Request) {
    return this.authService.forgotPassword(dto.email, req.ip);
  }

  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto.email, dto.code, dto.newPassword);
  }

}
