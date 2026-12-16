/**
 * Which pond a request is about.
 *
 * ══ ONE POND, SAID OUT LOUD ══
 * There is one pond and everybody is in it. That used to be an assumption
 * written into each query. It is a value now: the router works it out once
 * per request and hands it to whatever reads the pond.
 *
 * It exists so that a second kind of pond is a decision made here rather
 * than a search through every query. A pond of somebody's own would be
 * another member of `PondScope`, chosen by `pondScope` from the request,
 * and the compiler then stops at each place that has to say what it means
 * for that kind (see `listPond`). None of that is built: there is no second
 * kind, no column for one, and nothing below reads the request.
 */

/** Every kind of pond there is. One. */
export type PondScope = { kind: "public" };

/** The pond everybody shares. */
export const PUBLIC_POND: PondScope = { kind: "public" };

/** The pond this request is about. Today, always the public one. */
export function pondScope(_req: Request): PondScope {
  return PUBLIC_POND;
}

/**
 * For the `default:` of a switch over a scope's kind. It never runs; it is
 * there so a new kind fails to compile wherever a kind is switched on.
 */
export function unknownScope(kind: never): never {
  throw new Error(`unknown pond scope: ${String(kind)}`);
}
