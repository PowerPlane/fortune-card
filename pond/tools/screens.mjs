/**
 * Every screen of the pond as a picture: `npm run screens`.
 *
 * ══ WHAT THIS IS FOR ══
 * A refactor is supposed to change nothing a visitor can see, and "it looks
 * the same to me" is not evidence. This walks the pond on a seeded local
 * database and saves one PNG per screen, so a set captured before a change
 * can be compared with a set captured after it, pixel for pixel.
 *
 *   npm run screens -- capture before     walk the pond, save .screens/before/
 *   (change something, npm run build:client)
 *   npm run screens -- capture after
 *   npm run screens -- compare before after
 *
 * ══ WHY THE SAME RUN GIVES THE SAME PICTURES ══
 * The pond is alive: water moves, ducks drift, sparkles are random. So the
 * page's clock is installed and stepped by hand (nothing animates between
 * steps), `Math.random` is seeded, reduced motion is on, and the database is
 * the fixed one `dev:seed` writes, with fire ignition switched off.
 *
 * What stays random is on the SERVER: a newly released duck gets a random id
 * and key, and its place in the water follows from the id. Shots taken after
 * a release therefore photograph only the panel, with the link field masked.
 *
 * It starts its own dev server on its own database (`.screens/<name>.db`),
 * so it never touches `.local/dev.db` and can never touch a real pond.
 *
 * Playwright is not a dependency of this project. Install it once if this
 * says it is missing:  npm i -D --no-save playwright && npx playwright install chromium
 */

import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outRoot = join(root, ".screens");
const PORT = 3987;
const BASE = `http://localhost:${PORT}`;

/** Noon on the day the seed is dated, so "in the pond since today" holds. */
const CLOCK = new Date((1_796_860_800 + 12 * 3600) * 1000);
const SEED_KEY = "devduck0000000000000000000000001";
const VIEWPORT = { width: 390, height: 844 };

async function loadPlaywright() {
  try {
    // require, not import: a globally installed Playwright is found through
    // NODE_PATH, which only CommonJS resolution reads.
    return createRequire(import.meta.url)("playwright");
  } catch {
    console.error(
      "Playwright is not installed. Once:\n" +
        "  npm i -D --no-save playwright && npx playwright install chromium",
    );
    process.exit(1);
  }
}

function tsx(script, env, args = []) {
  execFileSync(process.execPath, ["--import", "tsx", join(root, "tools", script), ...args], {
    cwd: root,
    env,
    stdio: ["ignore", "ignore", "inherit"],
  });
}

async function startServer(name) {
  const db = join(outRoot, `${name}.db`);
  for (const suffix of ["", "-journal", "-wal", "-shm"]) rmSync(db + suffix, { force: true });
  const env = {
    ...process.env,
    TURSO_URL: `file:.screens/${name}.db`,
    TURSO_TOKEN: "",
    SESSION_SECRET: "screens-session-secret",
    ADMIN_PASSWORD: "screens-admin",
  };
  delete env.CARD_SECRET;
  tsx("dev-seed.ts", env, ["--quiet-fires"]);

  const child = spawn(
    process.execPath,
    ["--import", "tsx", join(root, "tools", "dev-server.ts"), "--port", String(PORT)],
    { cwd: root, env, stdio: ["ignore", "pipe", "inherit"] },
  );
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      // Not started is not the same as not running: take it down, or it
      // goes on holding the port after this script has given up on it.
      child.kill();
      reject(new Error("dev server did not start"));
    }, 20_000);
    child.stdout.on("data", (chunk) => {
      if (String(chunk).includes("The pond, locally")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on("exit", (code) => reject(new Error(`dev server exited ${code}`)));
  });
  return child;
}

/** A browser context with the clock, the dice and the motion all pinned. */
async function pinned(browser, locale = "en-US") {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 2,
    locale,
    timezoneId: "UTC",
    reducedMotion: "reduce",
    hasTouch: true,
    isMobile: true,
  });
  await context.addInitScript(() => {
    // mulberry32: small, seeded, and the same in every run.
    let a = 0x9e3779b9;
    Math.random = () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  });
  const page = await context.newPage();
  await page.clock.install({ time: CLOCK });
  await page.clock.pauseAt(new Date(CLOCK.getTime() + 1000));
  return { context, page };
}

/** Let the network finish, then step the clock a fixed distance. Twice. */
async function settle(page, ms = 4000) {
  // Capped: a page that keeps a request open (the admin does) is still a
  // page worth photographing, not a reason to hang the run.
  const idle = () => page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
  for (let i = 0; i < 2; i++) {
    await idle();
    await page.clock.runFor(ms);
  }
  await idle();
}

async function capture(name) {
  const { chromium } = await loadPlaywright();
  const dir = join(outRoot, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });

  // Both are started inside the `try` below, so that whichever fails, the
  // other is still shut down. A dev server left running keeps the port, and
  // every later run then dies on it.
  let server = null;
  let browser = null;
  let n = 0;
  /**
   * `only` photographs one element instead of the page. A mask is painted
   * over an element's whole box, so masking the full-screen canvas would
   * blank the panel drawn on top of it; for the shots after a release the
   * panel is the part worth comparing, so it is taken on its own.
   */
  const shot = async (page, slug, { mask = [], only = null } = {}) => {
    n += 1;
    const file = `${slug}.png`;
    // A sheet fades in over a fraction of a second of REAL time, which the
    // pinned clock does not own, so a picture could catch it part-way and
    // differ from the next run's. Every animation that has an end is taken
    // to it first.
    await page.evaluate(() => {
      for (const a of document.getAnimations()) {
        const end = a.effect?.getComputedTiming().endTime;
        if (Number.isFinite(Number(end))) a.finish();
      }
    });
    let clip;
    if (only) {
      // Two pixels in from the top: a sheet's dithered edge overlaps its
      // body there, and the water (with a randomly placed new duck in it)
      // shows through the gaps.
      const box = await page.locator(only).first().boundingBox();
      clip = { x: box.x, y: box.y + 2, width: box.width, height: box.height - 2 };
    }
    await page.screenshot({
      path: join(dir, file),
      clip,
      mask: mask.map((selector) => page.locator(selector)),
      maskColor: "#ff00ff",
    });
    console.log(`  ${file}`);
  };
  const press = (page, selector) => page.locator(selector).first().evaluate((el) => el.click());
  const byText = (page, text) => page.getByRole("button", { name: text, exact: true }).first();

  try {
    server = await startServer(name);
    browser = await chromium.launch();

    // ── a visitor, no coin ────────────────────────────────────────────────
    {
      const { context, page } = await pinned(browser);
      await page.goto(`${BASE}/`);
      await settle(page);
      await shot(page, "01-pond-visitor");

      await press(page, '.p-sr-btn[data-duck="seedduck02"]');
      await settle(page, 2000);
      await shot(page, "02-duck-card");

      await byText(page, "Report").click();
      await settle(page, 500);
      await shot(page, "03-report-sheet");

      await page.goto(`${BASE}/d/dev-duck`);
      await settle(page);
      await shot(page, "04-duck-page");

      await page.goto(`${BASE}/d/not-a-duck`);
      await settle(page);
      await shot(page, "05-duck-missing");

      await page.goto(`${BASE}/e/${"x".repeat(32)}`);
      await settle(page);
      await shot(page, "06-private-link-dead");

      await page.goto(`${BASE}/pondkeeper`);
      await settle(page, 500);
      await shot(page, "07-admin-login");

      await page.goto(`${BASE}/flash`);
      await settle(page, 500);
      await shot(page, "08-flash");
      await context.close();
    }

    // ── 繁體中文 ───────────────────────────────────────────────────────────
    {
      const { context, page } = await pinned(browser, "zh-TW");
      await page.goto(`${BASE}/`);
      await settle(page);
      await shot(page, "09-pond-visitor-zh");
      await press(page, '.p-sr-btn[data-duck="seedduck05"]');
      await settle(page, 2000);
      await shot(page, "10-duck-card-zh");
      await context.close();
    }

    // ── coming back by private link ───────────────────────────────────────
    {
      const { context, page } = await pinned(browser);
      await page.goto(`${BASE}/e/${SEED_KEY}`);
      await settle(page);
      await shot(page, "11-private-link-pond");

      await press(page, '.p-sr-btn[data-duck="seedduck01"]');
      await settle(page, 2000);
      await shot(page, "12-own-duck-card");
      await press(page, ".p-card-x");
      await settle(page, 500);

      await page.getByRole("button", { name: "Say something" }).first().click();
      await settle(page, 500);
      await shot(page, "13-say-composer");
      await byText(page, "Not now").click();
      await settle(page, 500);

      await page.getByRole("button", { name: "Your duck settings" }).first().click();
      await settle(page, 2000);
      await shot(page, "14-your-duck-settings");

      // A plain return visit: the key is in storage, the URL says nothing.
      await page.goto(`${BASE}/`);
      await settle(page);
      await press(page, '.p-sr-btn[data-duck="seedduck01"]');
      await settle(page, 2000);
      await shot(page, "15-own-duck-card-return-visit");
      await context.close();
    }

    /*
     * ── the states that are easy to break ─────────────────────────────────
     * The ways out of a sheet, and the days the network lets somebody down.
     * Numbered after everything else so the older numbers never move, and
     * walked HERE, before any coin is spent: a released duck lands somewhere
     * random, and every whole-page picture after it would differ run to run.
     */
    {
      const { context, page } = await pinned(browser);
      await page.goto(`${BASE}/`);
      await settle(page);
      await press(page, '.p-sr-btn[data-duck="seedduck03"]');
      await settle(page, 2000);
      await byText(page, "Report").click();
      await settle(page, 500);
      await byText(page, "Cancel").click();
      await settle(page, 500);
      await shot(page, "22-report-cancelled");

      await byText(page, "Report").click();
      await byText(page, "Spam").click();
      await byText(page, "Send report").click();
      await settle(page, 500);
      await shot(page, "23-report-sent");
      await page.keyboard.press("Escape");
      await settle(page, 500);
      await shot(page, "24-card-closed-by-escape");
      await context.close();
    }

    // ── the chrome on the water: the whistle and the zoom ─────────────────
    {
      const { context, page } = await pinned(browser);
      await page.goto(`${BASE}/`);
      await settle(page);
      await press(page, ".p-count");
      await settle(page, 500);
      await shot(page, "30-whistle-list");

      // The first keeper in the list. Only the chrome is pictured: the
      // ducks it calls are still swimming into their ring.
      await press(page, ".p-grow:nth-child(2)");
      await settle(page, 500);
      await shot(page, "31-whistle-called", { only: ".p-hud" });
      await shot(page, "32-whistle-pill", { only: ".p-whistle" });
      await press(page, ".p-whistle-x");
      await settle(page, 2000);

      await press(page, '.p-icon-btn[aria-label="Zoom in"]');
      await settle(page, 1500);
      await shot(page, "33-zoomed-in");
      await context.close();
    }

    // ── a coin: arrival to release ────────────────────────────────────────
    {
      const { context, page } = await pinned(browser);
      await page.goto(`${BASE}/?d=1`);
      await settle(page, 6000);
      await shot(page, "16-arrival");

      await byText(page, "Decorate it").click();
      await settle(page, 1000);
      await shot(page, "17-studio");

      await byText(page, "Skip").click();
      await settle(page, 1000);
      await page.getByPlaceholder("Sam").fill("Shot");
      await page.getByPlaceholder("Say something").fill("made by the screenshot run");
      await settle(page, 500);
      await shot(page, "18-sign");

      await byText(page, "Next").click();
      await settle(page, 1000);
      await shot(page, "19-contact");

      await byText(page, "Release my duck").click();
      await settle(page, 6000);
      // The duck's id, key and landing spot are the server's random numbers.
      await shot(page, "20-keep-the-link", { only: ".p-sheet-body", mask: [".p-link"] });

      await byText(page, "Done").click();
      await settle(page, 3000);
      await shot(page, "21-pond-bar-after-release", { only: ".p-cta" });
      await context.close();
    }

    // A coin whose session ran out while the duck was being decorated.
    {
      const { context, page } = await pinned(browser);
      await page.goto(`${BASE}/?d=2`);
      await settle(page, 6000);
      await byText(page, "Decorate it").click();
      await settle(page, 1000);
      await byText(page, "Skip").click();
      await settle(page, 1000);
      await byText(page, "Next").click();
      await settle(page, 1000);
      await context.clearCookies();
      await byText(page, "Release my duck").click();
      await settle(page, 2000);
      await shot(page, "25-release-expired", { only: ".p-sheet-body" });
      await context.close();
    }

    // A release that went through, and an answer that never came back.
    {
      const { context, page } = await pinned(browser);
      await page.goto(`${BASE}/?d=3`);
      await settle(page, 6000);
      await byText(page, "Decorate it").click();
      await settle(page, 1000);
      await byText(page, "Skip").click();
      await settle(page, 1000);
      await byText(page, "Next").click();
      await settle(page, 1000);
      // The server makes the duck; the phone never hears about it.
      await page.route("**/api/duck", async (route) => {
        await route.fetch();
        await route.abort("connectionreset");
      });
      await byText(page, "Release my duck").click();
      await settle(page, 2000);
      await shot(page, "26-release-answer-lost", { only: ".p-sheet-body" });
      await page.unroute("**/api/duck");
      await byText(page, "Release my duck").click();
      await settle(page, 6000);
      await shot(page, "27-release-second-try-lands", { only: ".p-sheet-body", mask: [".p-link"] });
      await context.close();
    }

    // Your duck's settings with no signal, then taking the duck out.
    {
      const { context, page } = await pinned(browser);
      await page.goto(`${BASE}/e/${SEED_KEY}`);
      await settle(page);
      await page.route(`**/api/duck/${SEED_KEY}`, (route) => route.abort("internetdisconnected"));
      await page.getByRole("button", { name: "Your duck settings" }).first().click();
      await settle(page, 2000);
      // Ducks released earlier in this run are in the water by now, at
      // random spots, so these two photograph the panel and the bar only.
      await shot(page, "28-settings-no-signal", { only: ".p-sheet-body" });
      await page.unroute(`**/api/duck/${SEED_KEY}`);
      await byText(page, "Try again").click();
      await settle(page, 2000);

      await byText(page, "Take my duck out").click();
      await byText(page, "Yes, take it out").click();
      await settle(page, 1000);
      await byText(page, "Back to the pond").click();
      await settle(page, 2000);
      await shot(page, "29-pond-after-taking-duck-out", { only: ".p-cta" });
      await context.close();
    }
  } finally {
    await browser?.close();
    server?.kill();
  }
  console.log(`\n  ${n} screens in .screens/${name}/\n`);
}

/** Count differing pixels in the browser, which already knows how to read a PNG. */
async function compare(a, b) {
  const { chromium } = await loadPlaywright();
  const dirA = join(outRoot, a);
  const dirB = join(outRoot, b);
  for (const dir of [dirA, dirB]) {
    if (!existsSync(dir)) {
      console.error(`No capture at ${dir}. Run: npm run screens -- capture <name>`);
      process.exit(1);
    }
  }
  const names = [...new Set([...readdirSync(dirA), ...readdirSync(dirB)])]
    .filter((f) => f.endsWith(".png"))
    .sort();
  const diffDir = join(outRoot, `${a}-vs-${b}`);
  rmSync(diffDir, { recursive: true, force: true });
  mkdirSync(diffDir, { recursive: true });

  const browser = await chromium.launch();
  const page = await browser.newPage();
  let changed = 0;
  for (const name of names) {
    const fileA = join(dirA, name);
    const fileB = join(dirB, name);
    if (!existsSync(fileA) || !existsSync(fileB)) {
      changed += 1;
      console.log(`  only in ${existsSync(fileA) ? a : b}:  ${name}`);
      continue;
    }
    const bufA = readFileSync(fileA);
    const bufB = readFileSync(fileB);
    if (bufA.equals(bufB)) {
      console.log(`  same      ${name}`);
      continue;
    }
    const result = await page.evaluate(
      async ([srcA, srcB]) => {
        const load = async (src) => {
          const img = new Image();
          img.src = src;
          await img.decode();
          const c = document.createElement("canvas");
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          const ctx = c.getContext("2d");
          ctx.drawImage(img, 0, 0);
          return { c, ctx, data: ctx.getImageData(0, 0, c.width, c.height) };
        };
        const A = await load(srcA);
        const B = await load(srcB);
        if (A.c.width !== B.c.width || A.c.height !== B.c.height) return { pixels: -1, png: "" };
        let pixels = 0;
        const out = A.ctx.createImageData(A.c.width, A.c.height);
        for (let i = 0; i < A.data.data.length; i += 4) {
          const same =
            A.data.data[i] === B.data.data[i] &&
            A.data.data[i + 1] === B.data.data[i + 1] &&
            A.data.data[i + 2] === B.data.data[i + 2];
          if (!same) pixels += 1;
          // Changed pixels in magenta over a faded copy of the first image.
          out.data[i] = same ? 255 - (255 - A.data.data[i]) / 4 : 255;
          out.data[i + 1] = same ? 255 - (255 - A.data.data[i + 1]) / 4 : 0;
          out.data[i + 2] = same ? 255 - (255 - A.data.data[i + 2]) / 4 : 255;
          out.data[i + 3] = 255;
        }
        A.ctx.putImageData(out, 0, 0);
        return { pixels, png: A.c.toDataURL("image/png") };
      },
      [bufA, bufB].map((buf) => `data:image/png;base64,${buf.toString("base64")}`),
    );
    if (result.pixels === 0) {
      console.log(`  same      ${name}`);
      continue;
    }
    changed += 1;
    if (result.png) {
      writeFileSync(join(diffDir, name), Buffer.from(result.png.split(",")[1], "base64"));
    }
    console.log(
      `  CHANGED   ${name}  ${result.pixels < 0 ? "different size" : `${result.pixels} pixels`}`,
    );
  }
  await browser.close();
  console.log(
    changed
      ? `\n  ${changed} of ${names.length} differ. Diffs in .screens/${a}-vs-${b}/\n`
      : `\n  All ${names.length} screens are identical.\n`,
  );
  process.exitCode = changed ? 1 : 0;
}

const [command, first, second] = process.argv.slice(2);
if (command === "capture" && first) await capture(first);
else if (command === "compare" && first && second) await compare(first, second);
else {
  console.log("usage:\n  npm run screens -- capture <name>\n  npm run screens -- compare <a> <b>");
  process.exitCode = 1;
}
