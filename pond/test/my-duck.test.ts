/**
 * Which duck this browser is holding.
 *
 * The saved private key is the only thing that makes a pond "yours", and it
 * was written without ever being checked and never taken away again.
 *
 * @vitest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetEditKey, quietFor, recallEditKey, rememberEditKey, rememberQuiet,
} from "../src/client/core/api.js";
import { adoptLinkKey, checkKey, resolveSavedKey, within } from "../src/client/core/my-duck.js";

const LIVE = "a".repeat(32);
const DEAD = "b".repeat(32);

/** A pond that knows exactly one key. Anything else is a 404. */
function pond(opts: { offline?: boolean; broken?: boolean } = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    if (opts.offline) throw new TypeError("network");
    if (opts.broken) return new Response(JSON.stringify({ error: "server error" }), { status: 500 });
    const url = String(input);
    if (url.endsWith(`/api/duck/${LIVE}`)) {
      return new Response(JSON.stringify({ duck: { id: "duck-live" } }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe("forgetting a key", () => {
  it("takes the key and the say cooldown with it", () => {
    rememberEditKey(LIVE);
    rememberQuiet(120);
    forgetEditKey();
    expect(recallEditKey()).toBeNull();
    expect(quietFor()).toBe(0);
  });

  it("leaves a different key alone when told which one to forget", () => {
    rememberEditKey(LIVE);
    forgetEditKey(DEAD);
    expect(recallEditKey()).toBe(LIVE);
    forgetEditKey(LIVE);
    expect(recallEditKey()).toBeNull();
  });
});

describe("a 404 the pond did not write", () => {
  // A bad deploy or a host error page answers 404 for every path. That is
  // the platform talking, not the pond, and the key is the only credential
  // a duck has: it is not thrown away on the word of an error page.
  const hostErrorPage = () =>
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response("<html>404: NOT_FOUND</html>", { status: 404 })));

  it("is not an answer about the duck", async () => {
    hostErrorPage();
    expect(await checkKey(LIVE)).toEqual({ state: "unknown" });
  });

  it("leaves the saved key alone", async () => {
    rememberEditKey(LIVE);
    hostErrorPage();
    expect(await resolveSavedKey()).toEqual({ key: LIVE, id: null });
    expect(recallEditKey()).toBe(LIVE);
  });
});

describe("checking a key", () => {
  it("names the duck for a key that opens one", async () => {
    pond();
    expect(await checkKey(LIVE)).toEqual({ state: "ok", id: "duck-live" });
  });

  it("says gone only when the pond says so", async () => {
    pond();
    expect(await checkKey(DEAD)).toEqual({ state: "gone" });
  });

  it("does not call a duck gone because the network is", async () => {
    pond({ offline: true });
    expect(await checkKey(LIVE)).toEqual({ state: "unknown" });
    pond({ broken: true });
    expect(await checkKey(LIVE)).toEqual({ state: "unknown" });
  });
});

describe("arriving by a private link", () => {
  it("remembers a link that opens a duck", async () => {
    pond();
    expect(await adoptLinkKey(LIVE)).toEqual({ key: LIVE, id: "duck-live", dead: false, unchecked: false });
    expect(recallEditKey()).toBe(LIVE);
  });

  it("does not let a dead link replace a working key", async () => {
    pond();
    rememberEditKey(LIVE);
    const got = await adoptLinkKey(DEAD);
    expect(got.dead).toBe(true);
    expect(got.key).toBe(LIVE);
    expect(recallEditKey()).toBe(LIVE);
  });

  it("forgets the saved key when the link for it is dead", async () => {
    pond();
    rememberEditKey(DEAD);
    expect(await adoptLinkKey(DEAD)).toEqual({ key: null, id: null, dead: true, unchecked: false });
    expect(recallEditKey()).toBeNull();
  });

  it("offline: keeps a link when there is nothing saved, and never overwrites", async () => {
    pond({ offline: true });
    expect((await adoptLinkKey(DEAD)).dead).toBe(false);
    expect(recallEditKey()).toBe(DEAD);

    rememberEditKey(LIVE);
    await adoptLinkKey(DEAD);
    expect(recallEditKey()).toBe(LIVE);
  });
});

describe("coming back with a saved key", () => {
  it("resolves it to the duck it opens", async () => {
    pond();
    rememberEditKey(LIVE);
    expect(await resolveSavedKey()).toEqual({ key: LIVE, id: "duck-live" });
  });

  it("forgets a key whose duck has been taken out", async () => {
    pond();
    rememberEditKey(DEAD);
    rememberQuiet(120);
    expect(await resolveSavedKey()).toEqual({ key: null, id: null });
    expect(recallEditKey()).toBeNull();
    expect(quietFor()).toBe(0);
  });

  it("keeps the key through a bad connection", async () => {
    pond({ offline: true });
    rememberEditKey(LIVE);
    expect(await resolveSavedKey()).toEqual({ key: LIVE, id: null });
    expect(recallEditKey()).toBe(LIVE);
  });

  it("asks nothing when there is no key", async () => {
    const fetchMock = pond();
    expect(await resolveSavedKey()).toEqual({ key: null, id: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("a link that could not be checked", () => {
  it("says so, so the page can, when another key is already saved", async () => {
    rememberEditKey(LIVE);
    pond({ broken: true });
    const held = await adoptLinkKey(DEAD);
    expect(held).toMatchObject({ key: LIVE, dead: false, unchecked: true });
    expect(recallEditKey()).toBe(LIVE);
  });

  it("is not flagged when the pond did answer, either way", async () => {
    pond();
    expect((await adoptLinkKey(LIVE)).unchecked).toBe(false);
    expect((await adoptLinkKey(DEAD)).unchecked).toBe(false);
  });
});

describe("waiting for an answer, but not for ever", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("hands over the answer when it comes in time", async () => {
    const answer = new Promise<string>((r) => setTimeout(() => r("duck"), 100));
    const got = within(answer, 1500);
    await vi.advanceTimersByTimeAsync(100);
    expect(await got).toBe("duck");
  });

  it("gives up with null when it does not, and never rejects", async () => {
    const never = new Promise<string>(() => {});
    const got = within(never, 1500);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await got).toBeNull();
  });
});
