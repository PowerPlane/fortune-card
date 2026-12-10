/**
 * Copy whatever `TURSO_URL` points at into a SQLite file on this machine.
 *
 * ══ IT ONLY READS ══
 * Every statement sent to the source is a SELECT, inside one read
 * transaction so the copy is a single moment of the pond rather than eleven
 * tables read a few seconds apart. Run it with a read-only token and the
 * database itself enforces that:
 *
 *   TURSO_URL="$(turso db show pond --url)" \
 *   TURSO_TOKEN="$(turso db tokens create pond --read-only --expiration 1d)" \
 *     npm run db:backup
 *
 * ══ IT COPIES THE SCHEMA THE DATABASE ACTUALLY HAS ══
 * Tables, indexes and triggers are read from `sqlite_master`, not from
 * `schema/`. A backup should hold what is there, including the
 * `migrations` ledger and anything applied by hand.
 *
 * ══ THE FILE IS PRIVATE ══
 * It holds the contacts table and every duck's edit key. It is written to
 * `backups/`, which is gitignored, and it should not leave this machine
 * except as a deliberate restore. Restoring is in docs/pond/HOSTING.md § 8.
 *
 * It checks its own work: every table is counted on both sides and the copy
 * is integrity-checked. Any mismatch exits non-zero.
 */

import { existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient, type InValue } from "@libsql/client";
import { explainConnectionFailure } from "../src/worker/env.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PAGE = 500;

const url = process.env.TURSO_URL;
if (!url) {
  console.error("TURSO_URL is not set. See docs/pond/HOSTING.md § 8.");
  process.exit(1);
}

/** `--out some/file.db`, or a timestamped file under backups/. */
const outArg = process.argv.indexOf("--out");
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");
const outFile = outArg >= 0 && process.argv[outArg + 1]
  ? resolve(process.cwd(), process.argv[outArg + 1]!)
  : join(root, "backups", `pond-${stamp}.db`);

if (existsSync(outFile)) {
  console.error(`${outFile} already exists. A backup never overwrites another.`);
  process.exit(1);
}
mkdirSync(dirname(outFile), { recursive: true });

/** Identifiers come from sqlite_master, not from a person, but quote anyway. */
const q = (name: string): string => `"${name.replace(/"/g, '""')}"`;

interface Master {
  type: string;
  name: string;
  sql: string;
}

const source = createClient({ url, authToken: process.env.TURSO_TOKEN });
const copy = createClient({ url: `file:${outFile}` });

let ok = true;
try {
  const tx = await source.transaction("read");
  // Foreign keys off while loading: rows arrive table by table, and a duck
  // may be copied before the card it points at. They are checked at the end.
  await copy.execute("PRAGMA foreign_keys = OFF");

  const master = (
    await tx.execute(
      `SELECT type, name, sql FROM sqlite_master
        WHERE sql IS NOT NULL
          AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
          AND name NOT LIKE 'libsql\\_%' ESCAPE '\\'
          AND name NOT LIKE '\\_litestream%' ESCAPE '\\'
        ORDER BY rowid`,
    )
  ).rows as unknown as Master[];

  const tables = master.filter((m) => m.type === "table");
  const rest = master.filter((m) => m.type !== "table");

  for (const t of tables) await copy.execute(t.sql);

  const counts: { table: string; source: number; copy: number }[] = [];
  for (const t of tables) {
    let offset = 0;
    for (;;) {
      const page = await tx.execute({
        sql: `SELECT * FROM ${q(t.name)} ORDER BY rowid LIMIT ? OFFSET ?`,
        args: [PAGE, offset],
      });
      if (page.rows.length === 0) break;
      const columns = page.columns.map(q).join(", ");
      const marks = page.columns.map(() => "?").join(", ");
      await copy.batch(
        page.rows.map((row) => ({
          sql: `INSERT INTO ${q(t.name)} (${columns}) VALUES (${marks})`,
          args: page.columns.map((_, i) => row[i] as InValue),
        })),
        "write",
      );
      offset += page.rows.length;
      if (page.rows.length < PAGE) break;
    }
    const n = async (c: { execute: (sql: string) => Promise<{ rows: unknown[] }> }) =>
      Number(Object.values((await c.execute(`SELECT COUNT(*) FROM ${q(t.name)}`)).rows[0] ?? {})[0]);
    counts.push({ table: t.name, source: await n(tx), copy: await n(copy) });
  }

  // Indexes and triggers last, so loading is plain inserts and no trigger
  // fires on the way in.
  for (const m of rest) await copy.execute(m.sql);
  tx.close();

  const width = Math.max(...counts.map((c) => c.table.length), 5);
  console.log(`\n  ${"table".padEnd(width)}  source    copy`);
  for (const c of counts) {
    const mark = c.source === c.copy ? "" : "   MISMATCH";
    if (mark) ok = false;
    console.log(
      `  ${c.table.padEnd(width)}  ${String(c.source).padStart(6)}  ${String(c.copy).padStart(6)}${mark}`,
    );
  }

  const integrity = String(
    Object.values((await copy.execute("PRAGMA integrity_check")).rows[0] ?? {})[0],
  );
  const orphans = (await copy.execute("PRAGMA foreign_key_check")).rows.length;
  if (integrity !== "ok") {
    ok = false;
    console.error(`\n  integrity_check: ${integrity}`);
  }
  if (orphans > 0) {
    // Reported, not fatal: it describes the source, and a backup that
    // refuses to exist because the original has a dangling row is no use.
    console.warn(`\n  note: ${orphans} row(s) point at a row that does not exist, as in the source.`);
  }
} catch (err) {
  ok = false;
  console.error(`\n${explainConnectionFailure(url, err)}`);
} finally {
  source.close();
  copy.close();
}

if (!ok) {
  rmSync(outFile, { force: true });
  console.error("\n  Backup FAILED and the partial file was removed. Nothing was written to the source.\n");
  process.exit(1);
}

console.log(
  [
    "",
    `  Backup written: ${outFile}`,
    "  It contains private contacts and edit keys. Keep it off the repository.",
    "",
  ].join("\n"),
);
