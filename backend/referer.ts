import type { ServerConfiguration } from './config';

/** Relative URLs and schemes that run code, such as `javascript:`, are not http(s). */
export function isHttpUrl(value: unknown): value is string {
  return parseHttpUrl(value) !== undefined;
}

/**
 * The control panel sends the user back to the referer, so it has to be a page that may contain the form:
 * on the own origin or on one from CORS_ORIGIN.
 */
export function isAllowedReferer(
  value: unknown,
  corsOrigin: ServerConfiguration['corsOrigin'],
  ownOrigin: string
): value is string {
  const url = parseHttpUrl(value);
  if (url === undefined) {
    return false;
  }
  if (url.origin === ownOrigin) {
    return true;
  }
  return Array.isArray(corsOrigin) ? corsOrigin.includes(url.origin) : corsOrigin;
}

function parseHttpUrl(value: unknown): URL | undefined {
  if (typeof value !== 'string' || !URL.canParse(value)) {
    return undefined;
  }
  const url = new URL(value);
  return url.protocol === 'http:' || url.protocol === 'https:' ? url : undefined;
}
