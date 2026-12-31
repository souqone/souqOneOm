import { buildCloudinaryStorageKey } from '../uploads/chat-media.validator';
import { LOCAL_UPLOAD_PREFIX, type CloudinaryResourceType } from '../uploads/chat-media.constants';
import { cloudinaryPublicIdSegments } from '../common/utils/cloudinary-url.util';

/** A file in our own storage, however its URL is written. */
export interface StoredFile {
  /** What the storage layer deletes; two URLs of one file share it. */
  storageKey: string;
  /** A substring of every stored URL of the file, to narrow a database search. */
  searchText: string;
}

const RESOURCE_TYPES: readonly string[] = ['image', 'video', 'raw'] satisfies CloudinaryResourceType[];
const SAFE_SEGMENT = /^[A-Za-z0-9_.-]+$/;

function isSafePath(segments: string[]): boolean {
  return (
    segments.length > 0 &&
    segments.every((segment) => SAFE_SEGMENT.test(segment) && segment !== '.' && segment !== '..')
  );
}

function localFile(pathname: string): StoredFile | null {
  const relativePath = pathname.slice(LOCAL_UPLOAD_PREFIX.length);
  return isSafePath(relativePath.split('/')) ? { storageKey: relativePath, searchText: relativePath } : null;
}

function decode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function cloudinaryFile(url: URL): StoredFile | null {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const [cloud, resourceType, deliveryType, ...rest] = url.pathname.split('/').filter(Boolean);
  if (!cloudName || cloud !== cloudName || !RESOURCE_TYPES.includes(resourceType) || deliveryType !== 'upload') {
    return null;
  }

  const path = decode(cloudinaryPublicIdSegments(rest).join('/'));
  if (path === null || !isSafePath(path.split('/'))) return null;

  // Raw publicIds include the extension; image and video publicIds do not.
  const publicId = resourceType === 'raw' ? path : path.replace(/\.[A-Za-z0-9]+$/, '');
  return {
    storageKey: buildCloudinaryStorageKey(resourceType as CloudinaryResourceType, publicId),
    searchText: publicId,
  };
}

/** The file a URL points at, or null when it is not a file of our own storage. */
export function parseStoredFile(url: string): StoredFile | null {
  const trimmed = url.trim();
  if (trimmed.startsWith(LOCAL_UPLOAD_PREFIX)) {
    return localFile(trimmed.split(/[?#]/)[0]);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const isDevUpload =
    process.env.NODE_ENV !== 'production' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
    parsed.pathname.startsWith(LOCAL_UPLOAD_PREFIX);
  if (isDevUpload) return localFile(parsed.pathname);

  return parsed.protocol === 'https:' && parsed.hostname === 'res.cloudinary.com'
    ? cloudinaryFile(parsed)
    : null;
}
