/**
 * One duck: its public page, its name in the address, making it, and
 * everything its owner can do with the private key.
 *
 * ══ THE ORDER INSIDE THIS FILE MATTERS ══
 * Three routes live under `/api/duck/`. The public page and the contact
 * route are matched first, because the last block reads the whole tail of
 * the path as an edit key and would take either for a key of its own.
 */

import type { DuckInput } from "../ducks.js";
import {
  deleteDuck, duckByEditKey, duckBySlug, renameDuck, topBumpers, updateDuck,
  validateDuck, validateScope,
} from "../ducks.js";
import { withdrawContact } from "../contact.js";
import { createDuck, releasedDuck, setContact } from "../release.js";
import { loadSession, readSessionCookie } from "../session.js";
import { normaliseSlug, slugTaken } from "../slug.js";
import { badRequest, cleanText, json, notFound } from "../util.js";
import { readJson, type Routes } from "./context.js";

export const ducksRoutes: Routes = async (ctx) => {
  const { req, env, url, path, headers } = ctx;

  // ── a duck's public page ────────────────────────────────────────────────
  // Checked before /api/duck/<editKey>: "by-slug" contains a hyphen and an
  // edit key cannot, so they can never collide, but order makes that
  // obvious rather than something you have to work out.
  if (path.startsWith("/api/duck/by-slug/") && req.method === "GET") {
    const duck = await duckBySlug(env, path.slice("/api/duck/by-slug/".length));
    if (!duck) return notFound(headers);
    // "Most bumps from" — free, now that bumps are per-pair.
    return json({ duck, bumpers: await topBumpers(env, duck.id) }, { headers });
  }

  if (path === "/api/slug/check" && req.method === "GET") {
    // Powers the "that one is taken" hint while someone types. It only
    // answers about the slug it was asked about, so it leaks nothing that
    // visiting /d/<slug> would not already reveal.
    const wanted = normaliseSlug(url.searchParams.get("s"));
    if (!wanted) return json({ ok: false, reason: "invalid" }, { headers });
    const taken = await slugTaken(env, wanted);
    return json({ ok: !taken, slug: wanted, reason: taken ? "taken" : null }, { headers });
  }

  if (path === "/api/slug" && req.method === "POST") {
    const body = await readJson(req);
    const editKey = typeof body?.editKey === "string" ? body.editKey : "";
    const result = await renameDuck(env, editKey, body?.slug);
    return result.ok
      ? json(result, { headers })
      : json(result, { status: result.reason === "taken" ? 409 : 400, headers });
  }

  // ── release ─────────────────────────────────────────────────────────────
  if (path === "/api/duck" && req.method === "POST") {
    const id = await readSessionCookie(env, req);
    const s = id ? await loadSession(env, id) : null;
    if (!s) return json({ error: "no session" }, { status: 401, headers });
    if (s.spentDuck) {
      // Still a refusal, and it says which duck: see `releasedDuck`.
      const duck = await releasedDuck(env, s.spentDuck);
      return json({ error: "already released", ...(duck ? { duck } : {}) },
        { status: 409, headers });
    }

    const body = await readJson(req);
    if (!body) return badRequest("bad body", headers);

    // The fortune comes from the SESSION, never from the client — the
    // browser can ask for a duck, it cannot choose which fortune it got.
    const checked = validateDuck({ ...body, fortune: s.fortune } as DuckInput);
    if ("error" in checked) return badRequest(checked.error, headers);

    // Same cleaning as public text. A contact never renders in the pond,
    // but it does render in admin, and a UTF-16 slice can split a surrogate
    // pair and leave a broken character in the one field David has to
    // actually read.
    const value = cleanText(body.contact, 120);
    // No contact is how "shared with nobody" is spelled: no row, nothing to
    // leak, nothing to have to delete later.
    const contact = value ? { value, scope: validateScope(body.scope) } : null;

    const made = await createDuck(env, s.id, s.cardId, checked, contact);
    if ("error" in made) {
      // Lost a race with this session's own other submit (a double tap, a
      // second tab). The winner's duck is this session's duck too.
      const now = await loadSession(env, s.id);
      const duck = now?.spentDuck ? await releasedDuck(env, now.spentDuck) : null;
      return json(
        duck ? { error: "already released", duck } : { error: made.error },
        { status: 409, headers },
      );
    }

    return json({ id: made.id, slug: made.slug, editKey: made.editKey },
      { status: 201, headers });
  }

  /*
   * ── taking back a contact ───────────────────────────────────────────────
   * Before the block below, because that one reads the whole tail of the
   * path as an edit key and would take "<key>/contact" for a key of its
   * own — a 404 that looks like a wrong link rather than a missing route.
   *
   * DELETE and nothing else. There is no GET here on purpose: a contact is
   * never read back out, not even to the person who left it. See
   * `contact.ts`.
   */
  if (path.startsWith("/api/duck/") && path.endsWith("/contact")) {
    if (req.method !== "DELETE" && req.method !== "PUT") return notFound(headers);
    const editKey = path.slice("/api/duck/".length, -"/contact".length);
    // The key has to name a real duck, or withdrawing from a key somebody
    // guessed would report the same "nothing to take back" as withdrawing
    // from your own empty duck — and that answer is worth a probe.
    if (!(await duckByEditKey(env, editKey))) return notFound(headers);

    if (req.method === "PUT") {
      const body = await readJson(req);
      if (!body) return badRequest("bad body", headers);
      // The same cleaning the release gives it. A contact never renders in
      // the pond, but it is still text somebody typed.
      const value = cleanText(body.contact, 120);
      if (!value) return badRequest("no contact", headers);
      await setContact(env, editKey, value);
      /*
       * Identical whether this replaced one or was the first. Same
       * argument as the DELETE below: "was there already a contact here"
       * is the question this route exists to refuse.
       */
      return json({ ok: true }, { headers });
    }

    /*
     * ══ THE ANSWER IS THE SAME EITHER WAY ══
     * This used to return `removed`, so the copy could say "Gone" or
     * "there was nothing to take back". Reviewed and dropped: that
     * boolean is the same bit this route refuses to serve over GET, just
     * spent destructively. "Did this person leave their number" is a
     * smaller leak than the number and still one nobody agreed to, and
     * arguing that from the GET while shipping it in the DELETE is not an
     * argument, it is a loophole.
     *
     * The withdrawal still happens. Only the report of what was there
     * before it is gone, and one sentence covers both cases honestly:
     * after this, nobody can reply either way.
     */
    await withdrawContact(env, editKey);
    return json({ ok: true }, { headers });
  }

  // ── the owner's own duck ────────────────────────────────────────────────
  if (path.startsWith("/api/duck/")) {
    const editKey = path.slice("/api/duck/".length);
    const duck = await duckByEditKey(env, editKey);
    if (!duck) return notFound(headers);

    if (req.method === "GET") return json({ duck }, { headers });

    if (req.method === "PATCH") {
      const body = await readJson(req);
      if (!body) return badRequest("bad body", headers);
      const checked = validateDuck({ ...body, fortune: duck.fortune } as DuckInput);
      if ("error" in checked) return badRequest(checked.error, headers);
      const ok = await updateDuck(env, editKey, checked);
      return ok ? json({ ok: true }, { headers }) : notFound(headers);
    }

    if (req.method === "DELETE") {
      // The contact goes with it, and so does everything else. One action.
      const ok = await deleteDuck(env, editKey);
      return ok ? json({ ok: true }, { headers }) : notFound(headers);
    }
  }

  return null;
};
