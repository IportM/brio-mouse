import type { IncomingMessage } from "node:http";

function isLoopbackHost(hostname: string) {
  const normalized = hostname.toLocaleLowerCase();
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized === "[::1]";
}

export function isLoopbackRequest(request: IncomingMessage) {
  const address = request.socket.remoteAddress ?? "";
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

export function publicOrigin(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("Public origin must be an exact HTTPS origin."); }
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash
    || isLoopbackHost(url.hostname) || value !== url.origin) {
    throw new Error("Public origin must be an exact HTTPS origin, without credentials, path or trailing slash.");
  }
  return url.origin;
}

export function productionRequestPolicy(origin?: string) {
  const expected = origin === undefined ? undefined : publicOrigin(origin);
  return (request: IncomingMessage) => {
    if (!isLoopbackRequest(request) || request.headers["sec-fetch-site"] === "cross-site") return false;
    try {
      if (expected) {
        // Only a loopback reverse proxy with the configured host and HTTPS transport is trusted.
        // Forwarded-Host, Forwarded and client-IP headers never determine the origin.
        return request.headers.host === new URL(expected).host
          && request.headers["x-forwarded-proto"] === "https"
          && (!request.headers.origin || request.headers.origin === expected);
      }
      return isLocalApiRequest(request) && (!request.headers.origin
        || new URL(request.headers.origin).origin === new URL(`http://${request.headers.host}`).origin);
    } catch { return false; }
  };
}

export function isLocalApiRequest(request: IncomingMessage) {
  const remoteAddress = request.socket.remoteAddress ?? "";
  const localSocket = remoteAddress === "127.0.0.1"
    || remoteAddress === "::1"
    || remoteAddress.startsWith("::ffff:127.");
  if (!localSocket || !request.headers.host) return false;

  try {
    if (!isLoopbackHost(new URL(`http://${request.headers.host}`).hostname)) return false;
    const origin = request.headers.origin;
    return !origin || isLoopbackHost(new URL(origin).hostname);
  } catch {
    return false;
  }
}
