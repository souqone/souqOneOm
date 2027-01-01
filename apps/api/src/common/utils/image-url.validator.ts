import { BadRequestException } from '@nestjs/common';

/**
 * Validates that an image URL is from a trusted local or Cloudinary source.
 * Supports:
 * 1. Local upload relative paths: e.g. `/uploads/12345-abc.jpg`
 * 2. Non-production localhost URLs: e.g. `http://localhost:3000/...` or `http://127.0.0.1:...`
 * 3. Production/Staging Cloudinary HTTPS URLs matching the configured cloud name:
 *    e.g. `https://res.cloudinary.com/<CLOUDINARY_CLOUD_NAME>/...`
 */
export const UNTRUSTED_IMAGE_URL_MESSAGE = 'الرابط غير مدعوم أو غير موثوق';

/**
 * The one rule for an image URL the API stores: true only for our own uploads
 * (see the list above). Every DTO and service that takes an image URL uses it,
 * through validateTrustedImageUrl or the IsTrustedImageUrl decorator.
 */
export function isTrustedImageUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false;

  const trimmed = url.trim();
  if (!trimmed) return false;

  // 1. Local upload paths: /uploads/... (no path traversal)
  if (trimmed.startsWith('/uploads/') && !trimmed.includes('..')) {
    return true;
  }

  // 2. Parse full URL
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    return false;
  }

  const isProduction = process.env.NODE_ENV === 'production';
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();

  // In production, if CLOUDINARY_CLOUD_NAME is unset, refuse everything
  if (isProduction && !cloudName) return false;

  const isLocalhost =
    !isProduction && (parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '127.0.0.1');

  const isCloudinary =
    parsedUrl.protocol === 'https:' &&
    parsedUrl.hostname === 'res.cloudinary.com' &&
    Boolean(
      cloudName &&
        (parsedUrl.pathname === `/${cloudName}` || parsedUrl.pathname.startsWith(`/${cloudName}/`)),
    );

  return isCloudinary || isLocalhost;
}

/** What the app takes for an address and shows as a picture, where typed words are also allowed. */
export const looksLikeAddress = (value: string): boolean => /^\s*(https?:|file:|content:|ph:|\/)/i.test(value);

/** The pictures of a list that holds typed words beside uploaded files, as an operator's licences do. */
export const addressesAmong = (entries: readonly string[] | null | undefined): string[] =>
  (entries ?? []).filter(looksLikeAddress);

/** Throws 400 when the URL is not one of our own uploads (isTrustedImageUrl). */
export function validateTrustedImageUrl(url: string): void {
  if (!isTrustedImageUrl(url)) {
    throw new BadRequestException(UNTRUSTED_IMAGE_URL_MESSAGE);
  }
}
