import { BadRequestException, GoneException } from '@nestjs/common';

/** Contract: 400 INVALID_CURSOR. The app starts the tab again with no cursor. */
export class InvalidFeedCursorException extends BadRequestException {
  constructor() {
    super({
      statusCode: 400,
      code: 'INVALID_CURSOR',
      message: 'رابط الصفحة غير صالح',
    });
  }
}

/** Contract: 410 FEED_SESSION_EXPIRED. The app opens a new session silently. */
export class FeedSessionExpiredException extends GoneException {
  constructor() {
    super({
      statusCode: 410,
      code: 'FEED_SESSION_EXPIRED',
      message: 'انتهت جلسة الصفحة الرئيسية',
    });
  }
}
