/**
 * What ducks do to each other: bump, speak, catch fire and get reported.
 */

import { duckByEditKey } from "../ducks.js";
import { bump, extinguish, report, say } from "../social.js";
import { badRequest, json, notFound } from "../util.js";
import { DUCK_ID, readJson, type Routes } from "./context.js";

export const socialRoutes: Routes = async (ctx) => {
  const { req, env, path, headers, visitor } = ctx;

  // ── bump ────────────────────────────────────────────────────────────────
  if (path === "/api/bump" && req.method === "POST") {
    const body = await readJson(req);
    const targetId = typeof body?.id === "string" ? body.id : "";
    if (!DUCK_ID.test(targetId)) return badRequest("bad id", headers);

    // The bumper proves it owns the duck doing the bumping. Without this,
    // anyone could spend a stranger's ten unreturned bumps for them — which
    // would turn the cap from a courtesy into a way to silence someone.
    const editKey = typeof body?.editKey === "string" ? body.editKey : "";
    const mine = await duckByEditKey(env, editKey);
    if (!mine) return json({ error: "make a duck to bump" }, { status: 403, headers });

    const result = await bump(env, mine.id, targetId);
    // `from` so the client can animate the right duck swimming over. It is
    // the caller's own duck — they just proved they own it — so this
    // discloses nothing they did not already send.
    if (result.ok) return json({ ...result, from: mine.id }, { headers });
    /*
     * `error` as well as `reason`, because that is the field `ApiError`
     * reads to build its message — and 409 covers two different answers
     * here. Without it the client saw a bare status and mapped BOTH the
     * ten-unreturned cap and a self-bump to "bump them back first", which
     * is advice that cannot be taken about a person who is you.
     */
    return result.reason === "unknown"
      ? notFound(headers)
      : json({ ...result, error: result.reason }, { status: 409, headers });
  }

  if (path === "/api/say" && req.method === "POST") {
    const body = await readJson(req);
    const editKey = typeof body?.editKey === "string" ? body.editKey : "";
    const duck = await duckByEditKey(env, editKey);
    if (!duck) return json({ error: "unknown duck" }, { status: 403, headers });
    const result = await say(env, duck.id, body?.text);
    return result.ok
      ? json({ ok: true, text: result.text, cooldown: result.cooldown }, { headers })
      : json({ ok: false, retryAfter: result.retryAfter }, { status: 429, headers });
  }

  if (path.startsWith("/api/fire/") && path.endsWith("/out") && req.method === "POST") {
    const duckId = path.slice("/api/fire/".length, -"/out".length);
    if (!DUCK_ID.test(duckId)) return badRequest("bad id", headers);
    // Being late is not an error — animate the extinguish regardless.
    const r = await extinguish(env, duckId, visitor);
    return json({ ok: true, ...r }, { headers });
  }

  // ── report ──────────────────────────────────────────────────────────────
  if (path === "/api/report" && req.method === "POST") {
    const body = await readJson(req);
    const duckId = typeof body?.id === "string" ? body.id : "";
    if (!DUCK_ID.test(duckId)) return badRequest("bad id", headers);

    const result = await report(env, duckId, visitor, body?.reason, body?.note);
    if (!result.ok) {
      return result.reason === "unknown" ? notFound(headers) : badRequest(result.reason, headers);
    }
    // `filed: false` means this visitor had already reported it. That is the
    // same outcome as reporting it, and the button says "Reported ✓" either
    // way — there is nothing here worth turning into an error.
    return json(result, { headers });
  }

  return null;
};
