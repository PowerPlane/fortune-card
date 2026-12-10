/**
 * The Pond — the API router.
 *
 * Platform-agnostic on purpose: `handle(req, env)` takes a web `Request` and
 * returns a web `Response`, and knows nothing about Vercel. `api/` holds the
 * three-line files that hand it one. That is what made the move off
 * Cloudflare a day's work instead of a rewrite, and it is what would make
 * the next move the same.
 *
 * Two things are worth reading before changing anything here:
 *
 *  1. `?d=` is checked exactly once (see session.ts) and never again.
 *  2. `?d=` is also FORGEABLE — anyone can type /?d=1. It proves a fortune
 *     was requested, not that a coin was inserted. Everything that could be
 *     abused because of that is rate-limited per card and per visitor (see
 *     limits.ts), and the honest threat model is in docs/pond/SECURITY.md.
 *
 * Served from ducky.davidyang.work — its own subdomain, because the apex
 * davidyang.work stays on Cargo.
 */

import { ensureCard } from "./keeper.js";
import { adminRoutes } from "./routes/admin.js";
import type { RouteContext, Routes } from "./routes/context.js";
import { ducksRoutes } from "./routes/ducks.js";
import { keeperRoutes } from "./routes/keeper.js";
import { pondRoutes } from "./routes/pond.js";
import { socialRoutes } from "./routes/social.js";
import { pondScope } from "./scope.js";
import { loadSession, mintSession, readSessionCookie, sweep, visitorHash } from "./session.js";
import type { Env } from "./types.js";
import { intParam, notFound, randomId, safeToken } from "./util.js";

const VISITOR_COOKIE = "pond_v";

/** Applied to every response. */
export function securityHeaders(extra?: HeadersInit): Headers {
  const h = new Headers(extra);
  h.set("x-content-type-options", "nosniff");
  h.set("x-frame-options", "DENY");
  // The edit link IS the credential, so it must never travel in a Referer
  // header to anything a duck's message happens to link to.
  h.set("referrer-policy", "no-referrer");
  h.set(
    "content-security-policy",
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
      "script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; " +
      "frame-ancestors 'none'",
  );
  return h;
}

/**
 * A stable-per-browser id used only to count rescues and reports once per
 * person, and to rate-limit minting. Not an IP, not a fingerprint; if it's
 * cleared, the worst that happens is someone gets a fresh allowance.
 */
export async function ensureVisitor(
  req: Request,
  env: Env,
): Promise<{ visitor: string; setCookie: string | null }> {
  const cookies = req.headers.get("cookie") ?? "";
  const match = cookies.match(/(?:^|;\s*)pond_v=([A-Za-z0-9]{8,64})/);
  if (match?.[1]) return { visitor: await visitorHash(env, match[1]), setCookie: null };

  const raw = randomId(24);
  const setCookie = [
    `${VISITOR_COOKIE}=${raw}`,
    "Path=/",
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
    "Max-Age=31536000",
  ].join("; ");
  return { visitor: await visitorHash(env, raw), setCookie };
}

/**
 * Exchange a fresh `?d=` for a session, if there is one to exchange.
 *
 * Lives here rather than in the shell renderer because both the pond page
 * and any future entry point need identical behaviour, and because getting
 * this wrong in one place only would be invisible until someone's duck
 * died on the submit button.
 */
export async function mintFromQuery(
  req: Request,
  env: Env,
  url: URL,
  visitor: string,
  /*
   * Two answers, because the page needs both and only this function is in
   * a position to give them. `cookie` is the session, if one was minted.
   * `card` is the serial ONCE ITS SIGNATURE HAS BEEN CHECKED, and null
   * otherwise — so a caller cannot accidentally use the unchecked one, as
   * `pondPage` was doing when it picked the page's language.
   */
): Promise<{ cookie: string | null; card: string | null }> {
  /*
   * ══ THE CARD REGISTERS ITSELF ══
   * Before anything else, and regardless of whether there is a fortune to
   * mint. A tap carrying a valid signature is a real card saying hello,
   * and that is the only introduction the pond needs — no CSV, no import
   * step, nothing to keep in step by hand.
   *
   * It runs even for `?d=0`, a card whose fortune window has closed,
   * because the card is no less real for having gone quiet.
   */
  const claimed = safeToken(url.searchParams.get("c"), 12);
  const real = await ensureCard(
    env,
    claimed,
    url.searchParams.get("g"),
    url.searchParams.get("t"),
  );

  // Verified or not, this is the only card this request will admit to.
  const card = real ? claimed : null;

  const digit = intParam(url.searchParams.get("d"), 0, 4);
  if (!digit || digit < 1) return { cookie: null, card };

  // Already holding a live session: leave it alone. Re-tapping a card
  // mid-decoration must not hand out a second fortune and orphan the first.
  const existing = await readSessionCookie(env, req);
  if (existing && (await loadSession(env, existing))) return { cookie: null, card };

  const minted = await mintSession(env, {
    digit,
    /*
     * ══ THE SERIAL IS A CLAIM UNTIL THE SIGNATURE AGREES ══
     * `ensureCard` answers exactly one question — was this a real card
     * saying hello — and its answer used to be thrown away, while the
     * serial went into the session straight from the query string. So a
     * session could be bound to a card nobody had touched, by anybody who
     * had once seen that card's URL.
     *
     * That was survivable while `mintSession` was the only thing reading
     * it: it refuses a serial absent from `cards`, so the worst outcome
     * was a duck attributed to a card that does exist. It stops being
     * survivable the moment a session can CLAIM a card (docs/pond/
     * KEEPER.md § 6). Keepership would go to whoever typed a serial,
     * which is the precise thing the signature scheme exists to prevent.
     *
     * Requiring the signature costs nothing real, because there is no
     * such thing as a genuine tap without one: `&c=`, `&g=` and `&t=` are
     * all written at provisioning and only the fortune digit is ever
     * patched (firmware config.h, the NDEF layout).
     *
     * A card flashed with the placeholder all-zero key therefore never
     * verifies, and its ducks carry no provenance at all. That is the
     * intended reading rather than a regression — such a card's token is
     * forgeable by anyone, so attributing anything to it was always a
     * fiction — but it does mean the fix is to reflash and erase, never a
     * row edit. See KEEPER.md § 6.
     */
    cardId: card,
    nonce: safeToken(url.searchParams.get("n"), 32),
    visitor,
  });
  return { cookie: minted ? minted.cookie : null, card };
}

/**
 * The routes, by what they are about, in the order they are tried.
 *
 * Each group answers or says "not mine". No two groups claim the same
 * path, so the order here decides nothing today; where order does matter
 * it is inside a group and written down there (see routes/ducks.ts).
 */
const ROUTES: readonly Routes[] = [
  pondRoutes,
  ducksRoutes,
  socialRoutes,
  keeperRoutes,
  adminRoutes,
];

/**
 * Everything under /api.
 *
 * `pathname` is passed in rather than read off the request, because on
 * Vercel `/api/*` arrives through a rewrite and a rewritten request carries
 * its DESTINATION path, not the one the visitor typed. `api/router.ts`
 * reassembles the real one and hands it over; nothing in this file needs to
 * know that happened, which is the point of the split.
 *
 * It falls back to `req.url` so that tests, and any platform that routes by
 * path natively, can call this with two arguments and get the obvious
 * behaviour.
 */
export async function handle(req: Request, env: Env, pathname?: string): Promise<Response> {
  const url = new URL(req.url);
  const path = (pathname ?? url.pathname).replace(/\/+$/, "") || "/";

  const { visitor, setCookie } = await ensureVisitor(req, env);
  const headers = securityHeaders();
  if (setCookie) headers.append("set-cookie", setCookie);

  const ctx: RouteContext = { req, env, url, path, visitor, headers, scope: pondScope(req) };
  for (const routes of ROUTES) {
    const answer = await routes(ctx);
    if (answer) return answer;
  }
  return notFound(headers);
}

/**
 * The daily cron, at 04:00. Sessions, nonces and spent rate-limit windows.
 *
 * Nothing time-sensitive lives here: fires ignite on read and go out by
 * arithmetic, so a sweep that runs late costs nothing.
 */
export async function scheduled(env: Env): Promise<void> {
  await sweep(env);
}
