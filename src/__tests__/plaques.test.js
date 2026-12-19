/**
 * @jest-environment node
 */
// QR plaques: code normalisation, atr.pet host routing in middleware.js (before
// the gate, never the app), the scan redirect and logging in /api/plaque, the
// gated lookups and registration, and the migration's seed groups.

import { handleGate } from "../../middleware";

const host = require("vm").runInThisContext("({ Request, Response, Headers, crypto })");
for (const k of ["Request", "Response", "Headers", "crypto"]) if (!globalThis[k]) globalThis[k] = host[k];

const fs = require("fs");
const path = require("path");
const PC = require("../../lib/plaqueCode");
const P = require("../../lib/plaques");
const plaque = require("../../api/plaque");
const gate = require("../../lib/gate");
const SNAPSHOT = require("../data/speciesContent.json");

const SECRET = "s".repeat(48);
const ENV = { ATR_GATE_SECRET: SECRET, VERCEL_ENV: "production", SUPABASE_URL: "https://db.test", SUPABASE_SECRET_KEY: "k" };

describe("plaque codes", () => {
  test("alphabet has no 0 O 1 I L and 31 symbols", () => {
    expect(PC.ALPHABET).toHaveLength(31);
    for (const c of "0O1IL") expect(PC.ALPHABET).not.toContain(c);
    expect(new Set(PC.ALPHABET).size).toBe(31);
  });

  test("normalisation: case-insensitive, slashes and spaces dropped, nothing else corrected", () => {
    expect(PC.normaliseCode("/ab2c")).toBe("AB2C");
    expect(PC.normaliseCode("ab2c/")).toBe("AB2C");
    expect(PC.normaliseCode(" Ab2C ")).toBe("AB2C");
    expect(PC.normaliseCode("%61b2c")).toBe("AB2C");
    for (const bad of ["", "/", "AB0C", "ABOC", "AB1C", "ABIC", "ABLC", "AB2", "AB2CD", "AB 2C", "AB2C/x", "../x", "%E0%A4%A", null, 42, "A".repeat(40)]) {
      expect(PC.normaliseCode(bad)).toBe("");
    }
  });

  test("the QR text is exactly HTTPS://ATR.PET/XXXX, 20 characters, QR alphanumeric only", () => {
    const u = PC.plaqueUrl("ab2c");
    expect(u).toBe("HTTPS://ATR.PET/AB2C");
    expect(u).toHaveLength(20);
    expect(/^[0-9A-Z $%*+\-./:]+$/.test(u)).toBe(true);
    expect(() => PC.plaqueUrl("nope")).toThrow();
  });

  test("random codes are valid", () => {
    let i = 0;
    const seq = [0, 30, 5, 17];
    expect(PC.randomCode(() => seq[i++ % 4])).toBe("2Z7K");
    for (let n = 0; n < 200; n++) expect(PC.CODE_RE.test(PC.randomCode((m) => Math.floor(Math.random() * m)))).toBe(true);
  });

  test("host check", () => {
    for (const h of ["atr.pet", "ATR.PET", "www.atr.pet", "atr.pet:443", "atr.pet."]) expect(PC.isPlaqueHost(h)).toBe(true);
    for (const h of ["app.allthingsreptile.com.au", "atr.pet.evil.com", "evilatr.pet", "x.atr.pet", "", null]) expect(PC.isPlaqueHost(h)).toBe(false);
  });
});

describe("middleware on atr.pet", () => {
  const rewriteOf = (res) => res.headers.get("x-middleware-rewrite");
  const req = (u, headers = {}) => new Request(u, { headers });

  test("every path is rewritten to the scan function, before the gate, with no cookie", async () => {
    for (const env of [ENV, { ...ENV, ATR_GATE_SECRET: "" }, { ...ENV, ATR_PUBLIC: "true" }]) {
      const res = await handleGate(req("https://atr.pet/AB2C"), env);
      const dest = new URL(rewriteOf(res));
      expect(dest.pathname).toBe("/api/plaque");
      expect(dest.searchParams.get("scan")).toBe("/AB2C");
      expect(dest.searchParams.has("src")).toBe(false);
      expect(res.headers.get("x-middleware-next")).toBeNull();
    }
  });

  test("lowercase, www, ?src=app, and paths that are not codes all go to the function (never the app)", async () => {
    const a = new URL(rewriteOf(await handleGate(req("https://www.atr.pet/ab2c?src=app&x=1"), ENV)));
    expect(a.searchParams.get("scan")).toBe("/ab2c");
    expect(a.searchParams.get("src")).toBe("app");
    expect(a.searchParams.has("x")).toBe(false);
    for (const p of ["/", "/index.html", "/static/js/main.js", "/species/carpet-python", "/id?invite=" + "a".repeat(43), "/admin", "/favicon.ico"]) {
      const res = await handleGate(req(`https://atr.pet${p}`), ENV);
      expect(res.headers.get("x-middleware-next")).toBeNull();
      expect(new URL(rewriteOf(res)).pathname).toBe("/api/plaque");
    }
  });

  test("a valid gate cookie changes nothing on atr.pet", async () => {
    const cookie = `${gate.COOKIE}=${await gate.signToken({ testerId: "t", exp: gate.nowSec() + 3600 }, SECRET)}`;
    const res = await handleGate(req("https://atr.pet/", { cookie }), ENV);
    expect(res.headers.get("x-middleware-next")).toBeNull();
  });

  test("robots.txt on atr.pet disallows everything", async () => {
    const res = await handleGate(req("https://atr.pet/robots.txt"), { ...ENV, ATR_PUBLIC: "true" });
    expect(await res.text()).toBe("User-agent: *\nDisallow: /\n");
  });

  test("the app host is unaffected", async () => {
    const res = await handleGate(req("https://app.allthingsreptile.com.au/AB2C"), ENV);
    expect(rewriteOf(res)).toBeNull();
    expect(await res.text()).toContain("coming 2027");
  });
});

// ── /api/plaque with a fake Supabase ──
const mockRes = () => {
  const r = { headers: {}, statusCode: 200, body: undefined };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.send = (b) => { r.body = b; return r; };
  return r;
};
const fakeDb = ({ plaques = [], groups = [] } = {}) => {
  const calls = [];
  const fetchImpl = jest.fn(async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ path: u.pathname, query: u.searchParams, method: init.method, body: init.body ? JSON.parse(init.body) : null, headers: init.headers });
    const eq = (k) => (u.searchParams.get(k) || "").replace(/^eq\./, "");
    const ok = (rows) => ({ ok: true, status: 200, json: async () => rows });
    if (u.pathname === "/rest/v1/plaques") return ok(plaques.filter(p => p.code === eq("code")));
    if (u.pathname === "/rest/v1/plaque_groups") return ok(groups.filter(g => g.slug === eq("slug")));
    if (u.pathname === "/rest/v1/plaque_scans" || u.pathname === "/rest/v1/plaque_registrations") return { ok: true, status: 201, json: async () => null };
    return { ok: false, status: 404, json: async () => null };
  });
  return { fetchImpl, calls };
};
const GROUPS = [{ slug: "bearded-dragon", name: "Bearded Dragon", species: ["central-bearded-dragon", "eastern-bearded-dragon", "pygmy-bearded-dragon"] }];
const PLAQUES = [
  { code: "AB2C", group_slug: "bearded-dragon", destination: null, status: "active" },
  { code: "ZZ9Z", group_slug: "bearded-dragon", destination: "https://allthingsreptile.com.au/collections/dragons", status: "active" },
  { code: "XX9X", group_slug: "bearded-dragon", destination: "https://evil.example/", status: "active" },
  { code: "RR2R", group_slug: "bearded-dragon", destination: null, status: "retired" },
];
let ipN = 0;
const run = async ({ method = "GET", query = {}, headers = {}, body, env = ENV, db = fakeDb({ plaques: PLAQUES, groups: GROUPS }) } = {}) => {
  const res = mockRes();
  await plaque({ method, query, body, headers: { "x-forwarded-for": `10.9.${Math.floor(ipN / 250)}.${ipN++ % 250}`, ...headers } }, res, { env, fetchImpl: db.fetchImpl, waitUntil: null });
  return { res, db };
};

describe("/api/plaque scans", () => {
  test("a valid code (any case) 302s to its group page and logs the scan with no IP or user agent", async () => {
    const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
    const { res, db } = await run({ query: { scan: "/ab2c" }, headers: { "user-agent": UA, "x-vercel-ip-city": "Lake%20Macquarie", "x-vercel-ip-country-region": "NSW", "x-vercel-ip-country": "AU", "x-vercel-ip-latitude": "-33.0" } });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("https://app.allthingsreptile.com.au/group/bearded-dragon?plaque=AB2C");
    expect(res.headers["cache-control"]).toBe("no-store");
    const ins = db.calls.find(c => c.path === "/rest/v1/plaque_scans");
    expect(ins.body).toEqual({ code: "AB2C", city: "Lake Macquarie", region: "NSW", country: "AU", device: "ios", source: "camera", destination: "https://app.allthingsreptile.com.au/group/bearded-dragon?plaque=AB2C" });
    const stored = JSON.stringify(ins.body);
    expect(stored).not.toMatch(/10\.9\.|Mozilla|-33/);
  });

  test("?src=app is recorded as an in-app scan", async () => {
    const { db } = await run({ query: { scan: "/AB2C", src: "app" } });
    expect(db.calls.find(c => c.path === "/rest/v1/plaque_scans").body.source).toBe("app");
  });

  test("an override destination wins; a foreign one is never followed", async () => {
    expect((await run({ query: { scan: "/ZZ9Z" } })).res.headers.location).toBe("https://allthingsreptile.com.au/collections/dragons");
    expect((await run({ query: { scan: "/XX9X" } })).res.headers.location).toBe("https://app.allthingsreptile.com.au/group/bearded-dragon?plaque=XX9X");
  });

  test("outside production the group page is a path on the same host (testable on the preview)", async () => {
    const { res } = await run({ query: { scan: "/AB2C" }, env: { ...ENV, VERCEL_ENV: "preview" } });
    expect(res.headers.location).toBe("/group/bearded-dragon?plaque=AB2C");
  });

  test("unknown, malformed and retired codes get the friendly page and log nothing", async () => {
    for (const scan of ["/QQ2Q", "/AB0C", "/hello/world", "/RR2R"]) {
      const { res, db } = await run({ query: { scan } });
      expect(res.statusCode).toBe(404);
      expect(res.body).toContain("We couldn't find that plaque");
      expect(res.body).toContain('href="https://allthingsreptile.com.au"');
      expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow");
      expect(db.calls.some(c => c.path === "/rest/v1/plaque_scans")).toBe(false);
    }
  });

  test("atr.pet/ goes to the store", async () => {
    const { res, db } = await run({ query: { scan: "/" } });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("https://allthingsreptile.com.au");
    expect(db.fetchImpl).not.toHaveBeenCalled();
  });

  test("Supabase down: the 'try again' page, not an error", async () => {
    const db = { fetchImpl: jest.fn(async () => ({ ok: false, status: 500, json: async () => null })) };
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    const { res } = await run({ query: { scan: "/AB2C" }, db });
    err.mockRestore();
    expect(res.statusCode).toBe(503);
    expect(res.body).toContain("We couldn't open that plaque just now");
  });

  test("a failed scan insert never blocks the redirect", async () => {
    const base = fakeDb({ plaques: PLAQUES, groups: GROUPS });
    const db = { fetchImpl: jest.fn(async (url, init) => (String(url).includes("plaque_scans") ? { ok: false, status: 500, json: async () => null } : base.fetchImpl(url, init))) };
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    const { res } = await run({ query: { scan: "/AB2C" }, db });
    err.mockRestore();
    expect(res.statusCode).toBe(302);
  });
});

describe("scan methods, bots and bodies", () => {
  test("HEAD gets the redirect but isn't counted; bots aren't counted; POST to a code is refused", async () => {
    const head = await run({ method: "HEAD", query: { scan: "/AB2C" } });
    expect(head.res.statusCode).toBe(302);
    expect(head.db.calls.some(c => c.path === "/rest/v1/plaque_scans")).toBe(false);
    const bot = await run({ query: { scan: "/AB2C" }, headers: { "user-agent": "facebookexternalhit/1.1" } });
    expect(bot.res.statusCode).toBe(302);
    expect(bot.db.calls.some(c => c.path === "/rest/v1/plaque_scans")).toBe(false);
    const post = await run({ method: "POST", query: { scan: "/AB2C" }, headers: { "content-type": "application/json" }, body: {} });
    expect(post.res.statusCode).toBe(405);
    expect(post.db.calls.some(c => c.path.includes("registrations"))).toBe(false);
  });

  test("a body that can't be parsed is a 400, not a crash", async () => {
    const res = mockRes();
    const req = { method: "POST", query: {}, headers: { "content-type": "application/json", "x-forwarded-for": "10.201.0.1", cookie: `${gate.COOKIE}=${await gate.signToken({ testerId: "t", exp: gate.nowSec() + 3600 }, SECRET)}` } };
    Object.defineProperty(req, "body", { get() { throw new Error("Invalid JSON"); } });
    await plaque(req, res, { env: ENV, fetchImpl: fakeDb().fetchImpl, waitUntil: null });
    expect(res.statusCode).toBe(400);
  });

  test("emails with control or non-ASCII space characters are refused before the database", () => {
    expect(P.validateRegistration({ code: "AB2C", email: "a\u0000@b.co", species: "x" }).ok).toBe(false);
    expect(P.validateRegistration({ code: "AB2C", email: "a\u0085b@c.co", species: "x" }).ok).toBe(false);
    expect(P.validateRegistration({ code: "AB2C", email: "a.b+c@d.com.au", species: "x" }).ok).toBe(true);
  });
});

describe("scan details", () => {
  test("device types", () => {
    expect(P.deviceFrom("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36")).toBe("android");
    expect(P.deviceFrom("Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Chrome/120 Safari/537.36")).toBe("tablet");
    expect(P.deviceFrom("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)")).toBe("tablet");
    expect(P.deviceFrom("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("desktop");
    expect(P.deviceFrom("facebookexternalhit/1.1")).toBe("bot");
    expect(P.deviceFrom("")).toBe("other");
  });
  test("geo is city level and sanitised", () => {
    expect(P.geoFrom({ "x-vercel-ip-city": "S%C3%A3o%20Paulo", "x-vercel-ip-country": "BR" })).toEqual({ city: "São Paulo", region: null, country: "BR" });
    expect(P.geoFrom({ "x-vercel-ip-city": "<script>", "x-vercel-ip-country": "AUS", "x-vercel-ip-country-region": "N S W" })).toEqual({ city: "script", region: null, country: null });
    expect(P.geoFrom({})).toEqual({ city: null, region: null, country: null });
  });
});

describe("/api/plaque gated lookups and registration", () => {
  const cookie = async () => ({ cookie: `${gate.COOKIE}=${await gate.signToken({ testerId: "t", exp: gate.nowSec() + 3600 }, SECRET)}` });
  const JSON_CT = { "content-type": "application/json" };

  test("no cookie or tester code before launch: 401 for group, code and register", async () => {
    for (const r of [{ query: { group: "bearded-dragon" } }, { query: { code: "AB2C" } }, { method: "POST", headers: JSON_CT, body: { code: "AB2C", email: "a@b.co", species: "central-bearded-dragon" } }]) {
      const { res, db } = await run(r);
      expect(res.statusCode).toBe(401);
      expect(db.calls.some(c => c.path.startsWith("/rest/v1/plaque"))).toBe(false);
    }
  });

  test("group and code lookups with a cookie, and openly after launch", async () => {
    const g = await run({ query: { group: "bearded-dragon" }, headers: await cookie() });
    expect(g.res.body).toEqual({ group: GROUPS[0] });
    const c = await run({ query: { code: "ab2c" }, headers: await cookie() });
    expect(c.res.body).toEqual({ plaque: { code: "AB2C", group: GROUPS[0] } });
    expect((await run({ query: { code: "RR2R" }, headers: await cookie() })).res.statusCode).toBe(404);
    expect((await run({ query: { group: "BAD SLUG" }, headers: await cookie() })).res.statusCode).toBe(404);
    expect((await run({ query: { group: "bearded-dragon" }, env: { ...ENV, ATR_PUBLIC: "true" } })).res.statusCode).toBe(200);
  });

  test("registration: validated, stored lower-cased with consent time only when ticked", async () => {
    const h = { ...JSON_CT, ...(await cookie()) };
    const a = await run({ method: "POST", headers: h, body: { code: "ab2c", email: " Keeper@Example.COM ", species: "pygmy-bearded-dragon", marketingConsent: false } });
    expect(a.res.statusCode).toBe(200);
    const row = a.db.calls.find(c => c.path === "/rest/v1/plaque_registrations");
    expect(row.query.get("on_conflict")).toBe("code,email");
    expect(row.body).toEqual({ code: "AB2C", email: "keeper@example.com", species: "pygmy-bearded-dragon", marketing_consent: false, consent_at: null });

    const b = await run({ method: "POST", headers: h, body: { code: "AB2C", email: "k@example.com", species: "central-bearded-dragon", marketingConsent: true } });
    const rowB = b.db.calls.find(c => c.path === "/rest/v1/plaque_registrations").body;
    expect(rowB.marketing_consent).toBe(true);
    expect(Number.isNaN(Date.parse(rowB.consent_at))).toBe(false);
  });

  test("registration refusals", async () => {
    const h = { ...JSON_CT, ...(await cookie()) };
    const bad = [
      [{ code: "AB2C", email: "nope", species: "central-bearded-dragon" }, 400],
      [{ code: "AB2C", email: "a@b.co", species: "carpet-python" }, 400],
      [{ code: "AB2C", email: "a@b.co", species: "central-bearded-dragon", marketingConsent: "yes" }, 400],
      [{ code: "QQ2Q", email: "a@b.co", species: "central-bearded-dragon" }, 404],
      [{ code: "RR2R", email: "a@b.co", species: "central-bearded-dragon" }, 404],
      [{ code: "A", email: "a@b.co", species: "central-bearded-dragon" }, 400],
    ];
    for (const [body, status] of bad) {
      const { res, db } = await run({ method: "POST", headers: h, body });
      expect(res.statusCode).toBe(status);
      expect(db.calls.some(c => c.path === "/rest/v1/plaque_registrations")).toBe(false);
    }
    expect((await run({ method: "POST", headers: await cookie(), body: { code: "AB2C" } })).res.statusCode).toBe(415);
    const honey = await run({ method: "POST", headers: h, body: { code: "AB2C", email: "a@b.co", species: "central-bearded-dragon", website: "spam" } });
    expect(honey.res.statusCode).toBe(200);
    expect(honey.db.calls.some(c => c.path === "/rest/v1/plaque_registrations")).toBe(false);
  });

  test("registration is rate limited per address", async () => {
    const h = { ...JSON_CT, ...(await cookie()), "x-forwarded-for": "10.200.0.1" };
    const codes = [];
    // Refused (ungated) tries don't use up the address's budget.
    for (let i = 0; i < 25; i++) expect((await run({ method: "POST", headers: { ...JSON_CT, "x-forwarded-for": "10.200.0.1" }, body: {} })).res.statusCode).toBe(401);
    for (let i = 0; i < 22; i++) codes.push((await run({ method: "POST", headers: h, body: { code: "AB2C", email: `a${i}@b.co`, species: "central-bearded-dragon" } })).res.statusCode);
    expect(codes.slice(0, 20).every(c => c === 200)).toBe(true);
    expect(codes[21]).toBe(429);
  });
});

describe("migration", () => {
  const sql = fs.readFileSync(path.join(__dirname, "../../supabase/migrations/20261220090000_plaques.sql"), "utf8");
  test("seed groups use real app slugs; Black-headed Python is the snake", () => {
    const slugs = new Set(SNAPSHOT.map(d => d.slug));
    const arrays = [...sql.matchAll(/array\[([^\]]+)\]/g)].map(m => [...m[1].matchAll(/'([a-z0-9-]+)'/g)].map(x => x[1]));
    expect(arrays).toHaveLength(10);
    for (const a of arrays) for (const s of a) expect(slugs.has(s)).toBe(true);
    expect(sql).toMatch(/'black-headed-python',\s*'Black-headed Python',\s*array\['black-headed-python'\]/);
    expect(sql).not.toContain("black-headed-monitor'");
  });
  test("RLS on, no anon/authenticated grants, service_role only", () => {
    for (const t of ["plaque_groups", "plaques", "plaque_scans", "plaque_registrations"]) {
      expect(sql).toContain(`alter table public.${t} enable row level security;`);
      expect(sql).toMatch(new RegExp(`grant [a-z, ]+ on table public\\.${t} to service_role;`));
    }
    expect(sql).not.toMatch(/grant [^;]*to (anon|authenticated)/);
    expect(sql).not.toMatch(/^\s+(ip|ip_address|user_agent|latitude|longitude)\s/im);
    expect(sql).not.toMatch(/\binet\b/);
  });
  test("the code check in SQL matches the app's alphabet", () => {
    expect(sql).toContain("^[2-9ABCDEFGHJKMNPQRSTUVWXYZ]{4}$");
    expect(PC.CODE_RE.source).toBe("^[2-9ABCDEFGHJKMNPQRSTUVWXYZ]{4}$");
  });
});
