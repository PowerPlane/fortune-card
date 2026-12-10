/**
 * The pond on this machine: `npm run dev`.
 *
 * ══ WHY NOT `vercel dev` ══
 * `vercel dev` needs the Vercel CLI, a linked project and a login, and once
 * linked it pulls the project's environment, which is one mistake away from
 * a local page writing to the real pond. This is a plain Node server with
 * no account behind it.
 *
 * ══ IT ROUTES BY READING vercel.json ══
 * Nothing here knows the pond's paths. A request is answered the way the
 * platform answers it: a file in `public/` first, then a function file in
 * `api/`, then the rewrites in vercel.json, calling the SAME `api/*.ts`
 * entry points production calls. So the `__path` reassembly, the slug and
 * key query parameters and the per-path headers are all exercised locally.
 * A route added to vercel.json works here without touching this file.
 *
 * ══ IT REFUSES A REMOTE DATABASE ══
 * With no TURSO_URL it uses `file:.local/dev.db`, created on first run. A
 * `libsql://` URL is refused unless `--remote` is passed, and `--remote`
 * should only ever mean the staging database. See docs/pond/HOSTING.md § 7.
 *
 *   npm run dev                  http://localhost:3000
 *   npm run dev -- --port 4000
 *   npm run dev -- --host 0.0.0.0   let a phone on the same Wi-Fi reach it
 *   npm run dev:seed             a few ducks to look at
 *   npm run build:client -- watch    in another terminal, to rebuild on save
 *
 * Cookies are `Secure`. Chrome and Firefox accept those on http://localhost;
 * Safari does not, so use one of the first two for a local session.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  headersFor, isLocalDatabase, rewrite, type HeaderRule, type Rewrite, hostFrom, localFile,
} from "./lib/vercel-routes.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "public");
const apiDir = join(root, "api");

const args = process.argv.slice(2);
const portArg = args.indexOf("--port");
const port = Number(portArg >= 0 ? args[portArg + 1] : (process.env.PORT ?? 3000));
const allowRemote = args.includes("--remote");
const host = hostFrom(args);

// ── environment ────────────────────────────────────────────────────────────
// Defaults are set BEFORE any api/ module is imported: env.ts reads them the
// first time a request needs the database. None of these are real secrets,
// and none of them is ever the card key. CARD_SECRET stays unset, so a local
// pond cannot verify a card claim, which is the honest answer for a machine
// that does not hold the key.
process.env.TURSO_URL ??= "file:.local/dev.db";
process.env.SESSION_SECRET ??= "dev-session-secret";
process.env.ADMIN_PASSWORD ??= "dev-admin";
process.env.CRON_SECRET ??= "dev-cron";

const dbUrl = process.env.TURSO_URL;
if (!isLocalDatabase(dbUrl)) {
  if (!allowRemote) {
    console.error(
      [
        "",
        "TURSO_URL points at a remote database, and the dev server will not",
        "use one by accident. Unset it to use the local file:",
        "",
        "    env -u TURSO_URL -u TURSO_TOKEN npm run dev",
        "",
        "To run against the STAGING database on purpose, pass --remote.",
        "Never the production one: local code is unreviewed code.",
        "",
      ].join("\n"),
    );
    process.exit(1);
  }
  console.warn(`\n  REMOTE DATABASE: ${dbUrl.replace(/\?.*$/, "")}\n  Make sure this is staging.\n`);
} else if (dbUrl.startsWith("file:")) {
  const file = localFile(root, dbUrl);
  mkdirSync(dirname(file), { recursive: true });
  if (!existsSync(file)) {
    // The same script production uses, so a local schema is never a
    // hand-copied one.
    execFileSync(process.execPath, ["--import", "tsx", join(root, "tools", "db-apply.ts")], {
      cwd: root,
      env: process.env,
      stdio: "inherit",
    });
  }
}

const config = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8")) as {
  rewrites: Rewrite[];
  headers: HeaderRule[];
};

const TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

type Entry = { fetch: (req: Request) => Promise<Response> };
const entries = new Map<string, Promise<Entry>>();

/** An `api/<name>.ts` entry point, or null when there is no such file. */
function entry(name: string): Promise<Entry> | null {
  if (!/^[a-z][a-z0-9-]*$/.test(name) || !existsSync(join(apiDir, `${name}.ts`))) return null;
  let loaded = entries.get(name);
  if (!loaded) {
    loaded = import(`../api/${name}.js`).then((m: { default: Entry }) => m.default);
    entries.set(name, loaded);
  }
  return loaded;
}

/** A file under public/, or null. Never anything outside it. */
function staticFile(pathname: string): string | null {
  if (pathname === "/" || pathname.includes("\0")) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const full = normalize(join(publicDir, decoded));
  if (!full.startsWith(publicDir + sep)) return null;
  return existsSync(full) && statSync(full).isFile() ? full : null;
}

async function body(req: IncomingMessage): Promise<Buffer | undefined> {
  if (req.method === "GET" || req.method === "HEAD") return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function toRequest(req: IncomingMessage, target: string): Promise<Request> {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) headers.append(key, v);
  }
  const payload = await body(req);
  return new Request(`http://${req.headers.host ?? `localhost:${port}`}${target}`, {
    method: req.method,
    headers,
    ...(payload?.length ? { body: new Uint8Array(payload) } : {}),
  });
}

async function send(res: ServerResponse, response: Response, extra: Record<string, string>) {
  res.statusCode = response.status;
  for (const [key, value] of Object.entries(extra)) res.setHeader(key, value);
  // set-cookie is the one header that is legitimately repeated: the shell
  // sets the visitor cookie and the session cookie on the same response.
  const cookies = response.headers.getSetCookie();
  response.headers.forEach((value, key) => {
    if (key !== "set-cookie") res.setHeader(key, value);
  });
  if (cookies.length) res.setHeader("set-cookie", cookies);
  res.end(Buffer.from(await response.arrayBuffer()));
}

const server = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? "/", `http://localhost:${port}`);
    const extra = headersFor(url.pathname, config.headers);

    // 1. The CDN: a file in public/ wins before any function runs.
    const file = staticFile(url.pathname);
    if (file) {
      res.statusCode = 200;
      res.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
      for (const [key, value] of Object.entries(extra)) res.setHeader(key, value);
      res.end(readFileSync(file));
      return;
    }

    // 2. A function file, then 3. the rewrites. Same order as the platform,
    //    which is what makes "no api/<name>.ts shadows a route" matter.
    const direct = /^\/api\/([^/]+)$/.exec(url.pathname);
    const target =
      direct && entry(direct[1]!)
        ? `${url.pathname}${url.search}`
        : rewrite(url.pathname, url.search, config.rewrites);

    const name = target ? /^\/api\/([^/?]+)/.exec(target)?.[1] : undefined;
    const handler = name ? entry(name) : null;
    if (!target || !handler) {
      res.statusCode = 404;
      res.end("not found");
      return;
    }

    const response = await (await handler).fetch(await toRequest(req, target));
    await send(res, response, extra);
    console.log(`  ${response.status}  ${req.method} ${url.pathname}`);
  })().catch((err) => {
    console.error("[dev]", err);
    if (!res.headersSent) res.statusCode = 500;
    res.end("dev server error");
  });
});

server.listen(port, host, () => {
  console.log(
    [
      "",
      `  The pond, locally:   http://localhost:${port}`,
      `  With a coin in it:   http://localhost:${port}/?d=1`,
      `  Admin (dev-admin):   http://localhost:${port}/pondkeeper`,
      `  Database:            ${dbUrl.replace(/\?.*$/, "")}`,
      host === "127.0.0.1"
        ? "  Reachable from:      this machine only (--host 0.0.0.0 to try it on a phone)"
        : `  Reachable from:      ${host}. Anyone on this network can open the admin.`,
      "",
    ].join("\n"),
  );
});
