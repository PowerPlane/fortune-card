/**
 * What a failed release means, so the screen can say the right thing.
 *
 * Every failure used to get the same sentence and the same retry button.
 * Two of them can never be fixed by pressing it: a session that has expired
 * stays expired, and a session that already made its duck stays spent. The
 * person pressed "Release my duck" until they gave up.
 */

import { ApiError } from "../core/api.js";
import type { StringKey } from "../ui/strings.js";

export interface ReleasedDuck {
  id: string;
  slug: string;
  editKey: string;
}

export type ReleaseFailure =
  /**
   * Not a failure at all: this session already made the duck, and the
   * refusal says which. The first answer was lost on the way back.
   */
  | { kind: "made"; duck: ReleasedDuck }
  /** 401, or a 409 that is not "already released". The session ran out. */
  | { kind: "expired" }
  /** 409 naming no duck. The coin is used and there is nothing to land on. */
  | { kind: "spent" }
  | { kind: "offline" }
  | { kind: "error" };

function duckIn(data: unknown): ReleasedDuck | null {
  const duck = (data as { duck?: Record<string, unknown> } | null)?.duck;
  if (!duck) return null;
  const { id, slug, editKey } = duck;
  return typeof id === "string" && typeof slug === "string" && typeof editKey === "string"
    ? { id, slug, editKey }
    : null;
}

export function classifyReleaseError(err: unknown): ReleaseFailure {
  if (!(err instanceof ApiError)) return { kind: "error" };
  if (err.status === 0) return { kind: "offline" };
  if (err.status === 401) return { kind: "expired" };
  if (err.status === 409) {
    const duck = duckIn(err.data);
    if (duck) return { kind: "made", duck };
    // Two refusals share this status. Only "already released" is a spent
    // coin. The other is the claim failing at the last instant with no
    // duck to show for it: the session ran out mid-request.
    return err.message === "already released" ? { kind: "spent" } : { kind: "expired" };
  }
  return { kind: "error" };
}

export interface FailureView {
  title: StringKey;
  body: StringKey;
  /**
   * `retry` puts the release button back. `pond` is for the failures that
   * button cannot fix: the only honest way on is out, with the draft kept.
   */
  action: "retry" | "pond";
}

/** What the release screen says and offers for each real failure. */
export function failureView(kind: Exclude<ReleaseFailure["kind"], "made">): FailureView {
  switch (kind) {
    case "expired":
      return { title: "live.expired", body: "live.expired.body", action: "pond" };
    case "spent":
      return { title: "live.spent", body: "live.spent.body", action: "pond" };
    case "offline":
      return { title: "live.offline", body: "live.offline.body", action: "retry" };
    case "error":
      return { title: "live.error", body: "live.error.body", action: "retry" };
  }
}
