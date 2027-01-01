import { SetMetadata } from '@nestjs/common';

export const THROTTLE_GUESTS_BY_DEVICE = 'throttleGuestsByDevice';

/**
 * Home plan G9: on these routes a guest is rate limited by a valid
 * X-Device-Id instead of the IP, so many phones behind one mobile network IP
 * don't share one limit. A wide limit per IP stays behind it. Signed-in
 * users are limited by their account, as on every other route.
 */
export const ThrottleGuestsByDevice = () => SetMetadata(THROTTLE_GUESTS_BY_DEVICE, true);
