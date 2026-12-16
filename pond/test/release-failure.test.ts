/**
 * What a failed release means. Every failure used to get the same button,
 * including the two that no amount of pressing it could ever fix.
 */

import { describe, expect, it } from "vitest";
import { ApiError } from "../src/client/core/api.js";
import { classifyReleaseError, failureView } from "../src/client/flows/release-failure.js";

describe("a release that did not come back with a duck", () => {
  it("is not a failure when the session already made the duck", () => {
    const duck = { id: "d1", slug: "humble-lily", editKey: "k".repeat(32) };
    const err = new ApiError("already released", 409, 0, { error: "already released", duck });
    expect(classifyReleaseError(err)).toEqual({ kind: "made", duck });
  });

  it("is a spent coin when the refusal names no duck", () => {
    expect(classifyReleaseError(new ApiError("already released", 409))).toEqual({ kind: "spent" });
    // A duck with a piece missing is not a duck to land on.
    const partial = new ApiError("already released", 409, 0, { duck: { id: "d1" } });
    expect(classifyReleaseError(partial)).toEqual({ kind: "spent" });
  });

  /*
   * The server has two 409s. "already released" is a spent coin. The other
   * is the claim failing at the last instant, which with no duck to name
   * means the session ran out mid-request: nobody made anything.
   */
  it("is an expired coin when the refusal is not 'already released'", () => {
    const err = new ApiError("session already used or expired", 409, 0, {
      error: "session already used or expired",
    });
    expect(classifyReleaseError(err)).toEqual({ kind: "expired" });
  });

  it("is an expired coin on 401", () => {
    expect(classifyReleaseError(new ApiError("no session", 401))).toEqual({ kind: "expired" });
  });

  it("is offline when the request never left", () => {
    expect(classifyReleaseError(new ApiError("offline", 0))).toEqual({ kind: "offline" });
  });

  it("is a plain retry for everything else", () => {
    expect(classifyReleaseError(new ApiError("server error", 500))).toEqual({ kind: "error" });
    expect(classifyReleaseError(new Error("boom"))).toEqual({ kind: "error" });
  });
});

describe("what the screen offers after a failed release", () => {
  it("offers the button again when pressing it again can work", () => {
    expect(failureView("offline")).toEqual({
      title: "live.offline", body: "live.offline.body", action: "retry",
    });
    expect(failureView("error")).toEqual({
      title: "live.error", body: "live.error.body", action: "retry",
    });
  });

  it("never offers a retry for a coin that has expired or is spent", () => {
    expect(failureView("expired")).toEqual({
      title: "live.expired", body: "live.expired.body", action: "pond",
    });
    expect(failureView("spent")).toEqual({
      title: "live.spent", body: "live.spent.body", action: "pond",
    });
  });
});
