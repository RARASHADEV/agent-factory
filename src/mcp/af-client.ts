/**
 * Thin HTTP client for the `af serve` service (AF-53) used by the MCP server.
 *
 * The MCP server is a *wrapper* — it owns no AF logic; it forwards each tool
 * call to the authenticated `af serve` HTTP surface. Config is env-driven:
 *
 *   AF_SERVICE_URL     base URL of the running service (default http://127.0.0.1:4150)
 *   AF_SERVICE_SECRET  the Bearer shared secret (same one `af serve` validates)
 *
 * `af serve` binds to the Tailscale interface by default (never 0.0.0.0), so set
 * AF_SERVICE_URL to the tailnet address if the MCP server runs off-box; on
 * Hanuman alongside the service, 127.0.0.1:4150 works.
 */

const DEFAULT_URL = 'http://127.0.0.1:4150';

export const AF_BASE = (process.env.AF_SERVICE_URL ?? DEFAULT_URL).replace(/\/+$/, '');
const SECRET = process.env.AF_SERVICE_SECRET ?? '';

export interface AfResponse {
  status: number;
  ok: boolean;
  body: unknown;
}

/** Returns a human-readable reason the client is misconfigured, or null. */
export function serviceConfigError(): string | null {
  if (!SECRET) {
    return 'AF_SERVICE_SECRET is not set — the MCP server cannot authenticate to `af serve`. '
      + 'Export the same Bearer secret the service was started with.';
  }
  return null;
}

/** Perform a single authenticated request against the AF service. Never throws
 *  on a non-2xx; returns the status + parsed body so tools can report honestly. */
export async function afRequest(
  method: string,
  path: string,
  opts: { query?: Record<string, string | undefined>; body?: unknown } = {},
): Promise<AfResponse> {
  const url = new URL(AF_BASE + path);
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (SECRET) headers.Authorization = `Bearer ${SECRET}`;

  let payload: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(opts.body);
  }

  const res = await fetch(url, { method, headers, body: payload });
  const text = await res.text();
  let body: unknown = text || null;
  try {
    if (text) body = JSON.parse(text);
  } catch {
    /* non-JSON response — keep the raw text */
  }
  return { status: res.status, ok: res.ok, body };
}
