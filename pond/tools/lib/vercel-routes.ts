/**
 * The part of vercel.json's routing that the pond actually uses, as plain
 * functions, so the local dev server routes the way production does.
 *
 * Deliberately a subset: `:name`, `:name*`, and raw regex groups in a
 * `source`, which is every pattern in this project's vercel.json. It is not
 * path-to-regexp and does not try to be. test/dev-routes.test.ts runs it
 * against the real vercel.json, so a new pattern this cannot read fails
 * there rather than at a kitchen table.
 */

import { resolve } from "node:path";

export interface Rewrite {
  source: string;
  destination: string;
}

export interface HeaderRule {
  source: string;
  headers: { key: string; value: string }[];
}

/** `/d/:slug` → /^\/d\/(?<slug>[^/]+)$/. Regex groups pass through as written. */
export function compile(source: string): RegExp {
  const body = source
    .replace(/:([A-Za-z_]\w*)\*/g, "(?<$1>.*)")
    .replace(/:([A-Za-z_]\w*)/g, "(?<$1>[^/]+)");
  return new RegExp(`^${body}$`);
}

/**
 * Where a request for `pathname` is rewritten to, or null.
 *
 * Matched parameters are substituted into the destination, and the
 * visitor's own query string is carried across behind them, which is what
 * lets `/?d=1&c=…` reach the function that mints the session. A key the
 * destination sets itself is never overridden by the visitor's.
 */
export function rewrite(pathname: string, search: string, rewrites: Rewrite[]): string | null {
  for (const rule of rewrites) {
    const match = compile(rule.source).exec(pathname);
    if (!match) continue;

    const groups = match.groups ?? {};
    const filled = rule.destination.replace(/:([A-Za-z_]\w*)\*?/g, (_, name: string) => {
      const raw = groups[name] ?? "";
      let value = raw;
      try {
        value = decodeURIComponent(raw);
      } catch {
        /* a malformed escape stays as typed; the function will refuse it */
      }
      // Path separators survive so `/api/duck/by-slug/x` reassembles.
      return encodeURIComponent(value).replace(/%2F/g, "/");
    });

    const [path, own = ""] = filled.split("?");
    const params = new URLSearchParams(own);
    for (const [key, value] of new URLSearchParams(search)) {
      if (!params.has(key)) params.append(key, value);
    }
    const query = params.toString();
    return query ? `${path}?${query}` : path!;
  }
  return null;
}

/** Every header vercel.json attaches to `pathname`, later rules winning. */
export function headersFor(pathname: string, rules: HeaderRule[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rule of rules) {
    if (!compile(rule.source).test(pathname)) continue;
    for (const { key, value } of rule.headers) out[key.toLowerCase()] = value;
  }
  return out;
}

/**
 * Is this a database on this machine?
 *
 * The one question every local tool asks before it writes anything: the dev
 * server, the seed and the screenshot run must never be pointed at the real
 * pond by a stray environment variable.
 */
export function isLocalDatabase(url: string): boolean {
  return url.startsWith("file:") || url === ":memory:";
}

/**
 * Where a `file:` database URL points on disk.
 *
 * `resolve`, not `join`: an absolute path is exactly where it says, and
 * `join` would have quietly rebuilt it inside the project, where a backup
 * full of private keys does not belong.
 */
export function localFile(root: string, url: string): string {
  return resolve(root, url.slice("file:".length).replace(/\?.*$/, ""));
}

/**
 * The address the dev server listens on.
 *
 * This machine only, unless `--host` asks for more (`--host 0.0.0.0` to try
 * the pond on a phone). The dev admin password is printed at startup and,
 * with `--remote`, the database behind it is the staging one, so the whole
 * network is not the default audience.
 */
export function hostFrom(args: string[]): string {
  const at = args.indexOf("--host");
  return (at >= 0 && args[at + 1]) || "127.0.0.1";
}
