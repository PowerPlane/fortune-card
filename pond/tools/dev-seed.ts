/**
 * A few ducks to look at: `npm run dev:seed`.
 *
 * Writes only to a LOCAL database file and refuses anything else, with no
 * flag to override it: there is no reason for made-up ducks to exist
 * anywhere but on this machine.
 *
 * Every id, key and timestamp is fixed, so two seeded databases are the same
 * database and a screenshot of one can be compared with a screenshot of the
 * other. Running it twice changes nothing.
 *
 *   npm run dev:seed
 *   npm run dev:seed -- --quiet-fires    no duck ever catches fire (screenshots)
 *
 * The private link it prints is for the local duck "Dev" only.
 */

import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { connect } from "../src/db/libsql.js";
import { isLocalDatabase } from "./lib/vercel-routes.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const url = process.env.TURSO_URL ?? "file:.local/dev.db";

if (!isLocalDatabase(url) || !url.startsWith("file:")) {
  console.error(
    `dev:seed only writes to a local file database. TURSO_URL is ${url.replace(/\?.*$/, "")}.\n` +
      "Unset it:  env -u TURSO_URL -u TURSO_TOKEN npm run dev:seed",
  );
  process.exit(1);
}

const file = join(root, url.slice("file:".length));
mkdirSync(dirname(file), { recursive: true });
if (!existsSync(file)) {
  execFileSync(process.execPath, ["--import", "tsx", join(root, "tools", "db-apply.ts")], {
    cwd: root,
    env: { ...process.env, TURSO_URL: url },
    stdio: "inherit",
  });
}

/** Fixed, so "in the pond for N days" reads the same on every run. */
const SEED_NOW = 1_796_860_800; // 2026-12-10 00:00:00 UTC
const DAY = 86_400;

const SEED_CARD = "DEVCARD1";
const SEED_EDIT_KEY = "devduck0000000000000000000000001";
const SEED_SLUG = "dev-duck";

interface SeedDuck {
  id: string;
  slug: string;
  key: string;
  fortune: number;
  tint: number;
  stickers: { id: string; x: number; y: number }[];
  name: string;
  message: string;
  daysAgo: number;
  /** Minted by the seeded card, so it reads "via Sam". */
  viaCard: boolean;
}

const key = (n: number): string => `seedkey${String(n).padStart(25, "0")}`;

const DUCKS: SeedDuck[] = [
  { id: "seedduck01", slug: SEED_SLUG, key: SEED_EDIT_KEY, fortune: 0, tint: 0,
    stickers: [{ id: "crown", x: 15, y: 2 }], name: "Dev", message: "the local duck", daysAgo: 0, viaCard: true },
  { id: "seedduck02", slug: "humble-lily", key: key(2), fortune: 1, tint: 3,
    stickers: [{ id: "bow", x: 15, y: 2 }, { id: "blush", x: 15, y: 5 }], name: "Mika", message: "hello from the bench", daysAgo: 1, viaCard: true },
  { id: "seedduck03", slug: "quiet-reed", key: key(3), fortune: 2, tint: 6,
    stickers: [{ id: "scarf", x: 13, y: 10 }], name: "Sam", message: "", daysAgo: 3, viaCard: true },
  { id: "seedduck04", slug: "brave-moss", key: key(4), fortune: 3, tint: 9,
    stickers: [{ id: "shades", x: 15, y: 5 }], name: "", message: "no name, just a message", daysAgo: 5, viaCard: false },
  { id: "seedduck05", slug: "little-luck", key: key(5), fortune: 1, tint: 1,
    stickers: [{ id: "tophat", x: 15, y: 2 }, { id: "bowtie", x: 13, y: 10 }, { id: "balloon", x: 5, y: 7 }],
    name: "小鴨", message: "今天運氣不錯", daysAgo: 8, viaCard: false },
  { id: "seedduck06", slug: "plain-duck", key: key(6), fortune: 0, tint: 11,
    stickers: [], name: "Jo", message: "A message that runs to the full ninety characters so the card has to wrap it over lines.", daysAgo: 13, viaCard: false },
  { id: "seedduck07", slug: "wizard-fen", key: key(7), fortune: 2, tint: 4,
    stickers: [{ id: "wizard", x: 15, y: 2 }, { id: "star", x: 10, y: 15 }], name: "Eighteen chars max", message: "", daysAgo: 21, viaCard: true },
  { id: "seedduck08", slug: "party-pond", key: key(8), fortune: 1, tint: 7,
    stickers: [{ id: "party", x: 15, y: 2 }, { id: "fish", x: 7, y: 13 }], name: "Ren", message: "bump me back", daysAgo: 34, viaCard: false },
];

const db = await connect(url);

await db
  .prepare(`INSERT OR IGNORE INTO cards (id, label, created) VALUES (?1, 'dev card', ?2)`)
  .bind(SEED_CARD, SEED_NOW - 40 * DAY)
  .run();
await db
  .prepare(
    `INSERT OR IGNORE INTO card_epochs (id, card_id, keeper_name, lang, counter, claimed)
     VALUES ('seed-epoch', ?1, 'Sam', 'en', 1, ?2)`,
  )
  .bind(SEED_CARD, SEED_NOW - 40 * DAY)
  .run();

for (const d of DUCKS) {
  const created = SEED_NOW - d.daysAgo * DAY;
  await db
    .prepare(
      `INSERT OR IGNORE INTO ducks
         (id, slug, edit_key, card_id, epoch_id, fortune, tint, stickers,
          paint, name, message, created, updated)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, '', ?9, ?10, ?11, ?11)`,
    )
    .bind(
      d.id, d.slug, d.key,
      d.viaCard ? SEED_CARD : null,
      d.viaCard ? "seed-epoch" : null,
      d.fortune, d.tint, JSON.stringify(d.stickers), d.name, d.message, created,
    )
    .run();
}

// A few bumps, so a card has somebody to show under "most bumps from".
const BUMPS: [string, string, number][] = [
  ["seedduck02", "seedduck01", 3],
  ["seedduck08", "seedduck01", 1],
  ["seedduck01", "seedduck02", 2],
  ["seedduck05", "seedduck06", 1],
];
for (const [from, to, total] of BUMPS) {
  await db
    .prepare(
      `INSERT OR IGNORE INTO bumps (from_duck, to_duck, total, first_at, last_at)
       VALUES (?1, ?2, ?3, ?4, ?4)`,
    )
    .bind(from, to, total, SEED_NOW)
    .run();
}

if (process.argv.includes("--quiet-fires")) {
  /*
   * Ignition is random and happens on read, which is right for a pond and
   * wrong for a screenshot. One already-extinguished fire dated far in the
   * future fails the "long enough since the last one" guard in
   * `maybeIgnite` forever, and is never drawn because it is out.
   */
  const far = 4_000_000_000;
  const have = await db.prepare(`SELECT 1 AS n FROM fires WHERE lit_at = ?1`).bind(far).first();
  if (!have) {
    await db
      .prepare(
        `INSERT INTO fires (duck_id, lit_at, burns_until, out_at, out_by)
         VALUES ('seedduck04', ?1, ?1, ?1, 'seed')`,
      )
      .bind(far)
      .run();
  }
}

db.close();

console.log(
  [
    "",
    `  ${DUCKS.length} ducks in ${url}`,
    `  Private link for "Dev":  /e/${SEED_EDIT_KEY}`,
    `  Public page:             /d/${SEED_SLUG}`,
    "",
  ].join("\n"),
);
