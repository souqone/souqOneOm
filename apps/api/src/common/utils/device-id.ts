import { BadRequestException } from '@nestjs/common';
import { isUUID } from 'class-validator';

/**
 * Reads the X-Device-Id header a guest's app sends (home plan G9). Missing or
 * empty is fine and gives null; present but not a UUID v4 is a 400, so a bad
 * header never becomes a shared rate-limit or interest key.
 */
export function readDeviceIdHeader(raw: string | string[] | undefined): string | null {
  if (raw === undefined) return null;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === '') return null;
  if (!isUUID(value, 4)) {
    throw new BadRequestException({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'X-Device-Id غير صالح',
    });
  }
  return value.toLowerCase();
}
