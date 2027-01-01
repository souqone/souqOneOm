/**
 * The publicId part of what follows `/upload/`: after the version segment when there is one,
 * otherwise after the leading transformation segments. The extension stays on the last one.
 */
export function cloudinaryPublicIdSegments(afterDelivery: string[]): string[] {
  const versionIndex = afterDelivery.findIndex((segment) => /^v\d+$/.test(segment));
  if (versionIndex !== -1) {
    return afterDelivery.slice(versionIndex + 1);
  }

  // Transformation segments contain commas or start with a parameter key (c_scale, w_100, q_auto).
  let first = 0;
  while (
    first < afterDelivery.length - 1 &&
    (afterDelivery[first].includes(',') || /^(?:[a-z]{1,3}_[a-zA-Z0-9_-]+)/.test(afterDelivery[first]))
  ) {
    first++;
  }
  return afterDelivery.slice(first);
}

/**
 * Extracts Cloudinary publicId from a given URL.
 *
 * Supports:
 * - Nested folders: e.g. "carone/users/avatars/user_123"
 * - Transformation segments: e.g. "/image/upload/c_scale,w_500,q_auto/..." or chained transformations
 * - Version prefixes: e.g. "/v1612345678/..." or "/v1/..."
 * - Stripping extensions: ".jpg", ".png", ".webp", ".jpeg", ".pdf", etc.
 *
 * Returns null if:
 * - URL is null, undefined, empty, or not a string
 * - Host is not res.cloudinary.com
 * - URL does not contain an upload delivery type followed by a valid publicId
 */
export function extractCloudinaryPublicId(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string' || url.trim() === '') {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }

  if (parsed.hostname !== 'res.cloudinary.com') {
    return null;
  }

  // Pathname: /<cloud_name>/<asset_type>/<delivery_type>/...
  const pathParts = parsed.pathname.split('/').filter(Boolean);
  if (pathParts.length < 4) {
    return null;
  }

  const assetType = pathParts[1];
  const deliveryType = pathParts[2];
  if (assetType !== 'image' || deliveryType !== 'upload') {
    return null;
  }

  const publicIdSegments = cloudinaryPublicIdSegments(pathParts.slice(3));
  if (publicIdSegments.length === 0) {
    return null;
  }

  const fullPath = publicIdSegments.join('/');

  // Strip file extension from the end (e.g., .jpg, .webp, .png, etc.)
  const withoutExt = fullPath.replace(/\.[a-zA-Z0-9]+$/, '');

  if (!withoutExt) {
    return null;
  }

  try {
    return decodeURIComponent(withoutExt);
  } catch {
    return null;
  }
}
