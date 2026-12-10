/**
 * Which duck this browser is holding, checked rather than assumed.
 *
 * The saved private key decides what the pond offers: a say button, settings,
 * bumping, the YOU tag. It used to be trusted on sight. Any `/e/<key>` link
 * was saved before anybody asked whether it opened a duck, so a mistyped or
 * long-dead link silently replaced a working key, and a key whose duck had
 * been taken out went on promising a duck forever.
 *
 * Everything here turns on one distinction. The pond saying "no such duck"
 * (a 404) is an ANSWER, and a key can be thrown away on it. A request that
 * failed any other way is not an answer, and a key is never thrown away
 * because a train went into a tunnel.
 */

import { ApiError, api, forgetEditKey, recallEditKey, rememberEditKey } from "./api.js";

export type KeyState =
  | { state: "ok"; id: string }
  /** The pond answered, and there is no such duck. */
  | { state: "gone" }
  /** No answer. Offline, or the pond is having a moment. */
  | { state: "unknown" };

/**
 * Is this error the pond itself saying "no such duck"?
 *
 * The status alone is not enough. A bad deploy, or the host's own error
 * page, answers 404 for every path, and that is the platform talking. The
 * key is the only credential a duck has, so it is given up only on the
 * pond's own words: the JSON body its `notFound()` writes.
 */
export function saysNoSuchDuck(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404 && err.message === "not found";
}

export async function checkKey(key: string): Promise<KeyState> {
  try {
    const res = await api.mine(key);
    const id = typeof res.duck?.id === "string" ? res.duck.id : null;
    return id ? { state: "ok", id } : { state: "unknown" };
  } catch (err) {
    return saysNoSuchDuck(err) ? { state: "gone" } : { state: "unknown" };
  }
}

export interface Held {
  /** The key this browser should go on using, if any. */
  key: string | null;
  /** The duck it opens, when the pond has confirmed it. */
  id: string | null;
}

/**
 * A private link has just been opened. Decide whether it becomes the key.
 *
 *   opens a duck     it is the key now.
 *   opens nothing    it never replaces a key that works; and if it WAS the
 *                    saved key, that key is dead and is forgotten.
 *   no answer        kept only when nothing else is saved, so a first visit
 *                    on a new phone survives a bad connection.
 */
export async function adoptLinkKey(linkKey: string): Promise<Held & { dead: boolean }> {
  const checked = await checkKey(linkKey);

  if (checked.state === "ok") {
    rememberEditKey(linkKey);
    return { key: linkKey, id: checked.id, dead: false };
  }

  if (checked.state === "gone") {
    forgetEditKey(linkKey);
    return { key: recallEditKey(), id: null, dead: true };
  }

  if (recallEditKey() === null) rememberEditKey(linkKey);
  return { key: recallEditKey(), id: null, dead: false };
}

/**
 * A plain return visit: is the saved key still good?
 *
 * This is also what marks your own duck. Without it the pond only knew
 * which duck was yours in the session that made it or on a visit by private
 * link; on every other visit your own duck's card offered to bump itself.
 */
export async function resolveSavedKey(): Promise<Held> {
  const key = recallEditKey();
  if (!key) return { key: null, id: null };

  const checked = await checkKey(key);
  if (checked.state === "ok") return { key, id: checked.id };
  if (checked.state === "gone") {
    forgetEditKey(key);
    return { key: null, id: null };
  }
  return { key, id: null };
}
