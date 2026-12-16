/**
 * The pond's refresh timer. It used to run every twenty seconds for as long
 * as the tab existed, including the hours it spent in a pocket.
 *
 * @vitest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startPoller } from "../src/client/core/poller.js";

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  setHidden(false);
});
afterEach(() => vi.useRealTimers());

describe("the pond poller", () => {
  it("runs on the interval while the tab is visible", () => {
    const run = vi.fn();
    const p = startPoller(run, 20_000, document);
    vi.advanceTimersByTime(60_000);
    expect(run).toHaveBeenCalledTimes(3);
    p.stop();
  });

  it("asks nothing while hidden, and catches up once on return", () => {
    const run = vi.fn();
    const p = startPoller(run, 20_000, document);
    setHidden(true);
    vi.advanceTimersByTime(10 * 60_000);
    expect(run).not.toHaveBeenCalled();

    setHidden(false);
    expect(run).toHaveBeenCalledTimes(1);
    p.stop();
  });

  it("does not refresh for a glance away that missed nothing", () => {
    const run = vi.fn();
    const p = startPoller(run, 20_000, document);
    setHidden(true);
    vi.advanceTimersByTime(5_000);
    setHidden(false);
    expect(run).not.toHaveBeenCalled();
    p.stop();
  });

  it("stays quiet while paused, and refreshes at once on resume", () => {
    const run = vi.fn();
    const p = startPoller(run, 20_000, document);
    p.pause();
    vi.advanceTimersByTime(60_000);
    setHidden(true);
    setHidden(false);
    expect(run).not.toHaveBeenCalled();

    p.resume();
    expect(run).toHaveBeenCalledTimes(1);
    p.stop();
  });

  it("stops for good", () => {
    const run = vi.fn();
    const p = startPoller(run, 20_000, document);
    p.stop();
    vi.advanceTimersByTime(60_000);
    setHidden(true);
    vi.advanceTimersByTime(60_000);
    setHidden(false);
    expect(run).not.toHaveBeenCalled();
  });
});
