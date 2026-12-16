/**
 * The pond's refresh timer.
 *
 * ══ A TAB IN A POCKET ASKS NOTHING ══
 * This was a bare `setInterval`, so a pond left open in a background tab
 * asked the server for every duck every twenty seconds, all night. Each of
 * those requests is also where fires are lit, so an unwatched tab was
 * lighting fires for nobody. Now a tick that lands while the page is hidden
 * is skipped, and coming back to the tab refreshes once if anything was
 * missed.
 *
 * ══ PAUSED IS A DIFFERENT THING FROM HIDDEN ══
 * A screen that covers the water (the studio, settings) pauses polling
 * because there is nothing on screen to update. Resuming refreshes at once:
 * the person is looking at the pond again and it may be minutes old.
 *
 * It is its own object so that whoever pauses it does not depend on where
 * in a two-thousand-line function a `let` happens to be declared. That was
 * a real crash: "Cannot access 'polling' before initialization", on the
 * first tap of a real card.
 */

export interface Poller {
  pause(): void;
  resume(): void;
  stop(): void;
}

/**
 * `doc` is whose visibility to watch. It is handed in, not assumed: this
 * file is in core, and core does not reach for the page.
 */
export function startPoller(run: () => void, everyMs: number, doc: Document): Poller {
  let paused = false;
  /** A tick fell while hidden, so the pond on screen is known to be stale. */
  let missed = false;

  const timer = setInterval(() => {
    if (paused) return;
    if (doc.hidden) {
      missed = true;
      return;
    }
    run();
  }, everyMs);

  const onVisibility = (): void => {
    if (doc.hidden || paused || !missed) return;
    missed = false;
    run();
  };
  doc.addEventListener("visibilitychange", onVisibility);

  return {
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
      missed = false;
      run();
    },
    stop() {
      clearInterval(timer);
      doc.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
