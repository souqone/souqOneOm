import type { AuthTokenService } from './auth-token.service';

export type JwtPayload = {
  sub: string;
  email?: string;
  username: string;
  role: string;
  verified?: boolean;
  purpose?: 'email-verify';
  tv?: number;
};

/** The account must enter the emailed code before it gets a session. */
export type VerificationChallenge = {
  requiresVerification: true;
  verificationToken: string;
  emailSent: boolean;
  user: { email: string };
  accessToken?: undefined;
  refreshToken?: undefined;
};

export type AuthSession = {
  accessToken: string;
  refreshToken: string;
  user: ReturnType<AuthTokenService['sanitizeUser']>;
  requiresVerification?: undefined;
  verificationToken?: undefined;
  emailSent?: undefined;
  alreadyVerified?: undefined;
  message?: undefined;
};

/** verify-email on an account that is already verified: no session is issued. */
export type AlreadyVerified = {
  message: string;
  alreadyVerified: true;
  accessToken?: undefined;
  refreshToken?: undefined;
  user?: undefined;
};
