/**
 * Adds a Cloudinary delivery transformation to an image URL (G4).
 *
 * Only `https://res.cloudinary.com/<cloud>/image/upload/...` URLs change: the
 * transformation goes right after `/upload/`, so an existing transformation or
 * version segment stays as it is (Cloudinary chains them). Any other URL, or a
 * URL that already starts with the same transformation, comes back unchanged.
 */
export function withCloudinaryTransform(url: unknown, transformation: string): unknown {
  if (typeof url !== 'string' || !url) return url;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'res.cloudinary.com') return url;
  const marker = '/image/upload/';
  const at = parsed.pathname.indexOf(marker);
  if (at === -1) return url;
  const before = parsed.pathname.slice(0, at + marker.length);
  const after = parsed.pathname.slice(at + marker.length);
  if (after.startsWith(`${transformation}/`)) return url;
  parsed.pathname = `${before}${transformation}/${after}`;
  return parsed.toString();
}

/** Seller avatar on a card: 96 px wide (contract R3). */
export const AVATAR_TRANSFORMATION = 'w_96,f_auto,q_auto';
/** Small card and strip image (applied when the page is built, by card size). */
export const CARD_SMALL_TRANSFORMATION = 'w_400,f_auto,q_auto';
/** Large card image. */
export const CARD_LARGE_TRANSFORMATION = 'w_800,f_auto,q_auto';
