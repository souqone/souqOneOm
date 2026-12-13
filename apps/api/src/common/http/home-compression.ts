import compression from 'compression';
import type { Request, RequestHandler, Response } from 'express';

/**
 * gzip for the home feed routes only (smart home plan, performance section).
 * A feed page of 20 cards is mostly repeated keys, so it shrinks a lot on the
 * phone's network. Other routes are left as they were, and the SSE stream at
 * /events is never compressed, because compression would hold its events back.
 */
export const HOME_COMPRESSION_PREFIX = '/api/v1/home';

/** Below this size gzip costs more than it saves. */
export const HOME_COMPRESSION_THRESHOLD_BYTES = 1024;

export function isHomeRoute(url: string | undefined): boolean {
  const path = (url ?? '').split('?')[0];
  return path === HOME_COMPRESSION_PREFIX || path.startsWith(`${HOME_COMPRESSION_PREFIX}/`);
}

export function shouldCompressHome(req: Request, res: Response): boolean {
  if (!isHomeRoute(req.originalUrl ?? req.url)) return false;
  return compression.filter(req, res);
}

export function homeCompression(): RequestHandler {
  return compression({ filter: shouldCompressHome, threshold: HOME_COMPRESSION_THRESHOLD_BYTES });
}
