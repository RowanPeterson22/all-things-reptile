/**
 * @jest-environment node
 */
// Keeper accounts, My animals and plaque claims through /api/plaque, against
// a small in-memory Supabase (Auth user check + the PostgREST calls used).

const host = require("vm").runInThisContext("({ Request, Response, Headers, crypto })");
for (const k of ["Request", "Response", "Headers", "crypto"]) if (!globalThis[k]) globalThis[k] = host[k];

const plaque = require("../../api/plaque");
const gate = require("../../lib/gate");
const K = require("../../lib/keepers");
const C = require("../../lib/claimCode");

const SECRET = "s".repeat(48);
const ENV = { ATR_GATE_SECRET: SECRET, VERCEL_ENV: "production", SUPABASE_URL: "https://db.test", SUPABASE_SECRET_KEY: "k" };
const ALICE = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", email: "alice@example.com" };
const BOB = { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", email: "bob@example.com" };
const TOKENS = { "a.b.alice": { ...ALICE, email_confirmed_at: "2026-12-20T00:00:00Z" }, "a.b.bob": { ...BOB, email_confirmed_at: "2026-12-20T00:00:00Z" }, "a.b.unconfirmed": { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", email: "c@x.co", email_confirmed_at: null } };

const eqv = (q, k) => { const v = q.get(k); return v && v.startsWith("eq.") ? v.slice(3) : null; };
const fakeSupabase = ({ plaques = [], groups = [] } = {}) => {
  const db = { plaques: plaques.map(p => ({ status: "active", species: null, group_slug: null, destination: null, claim_code_hash: null, owner_user_id: null, claimed_at: null, ...p })), groups, keepers: [], animals: [], deletedUsers: [] };
  let n = 0;
  const ok = (body, status = 200) => ({ ok: true, status, json: async () => body });
  const fetchImpl = jest.fn(async (url, init = {}) => {
    const u = new URL(url);
    const q = u.searchParams;
    const m = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    if (u.pathname === "/auth/v1/user") {
      const t = String(init.headers.Authorization || "").replace(/^Bearer /, "");
      return TOKENS[t] ? ok(TOKENS[t]) : { ok: false, status: 401, json: async () => ({}) };
    }
    if (u.pathname.startsWith("/auth/v1/admin/users/") && m === "DELETE") {
      const id = decodeURIComponent(u.pathname.split("/").pop());
      db.deletedUsers.push(id);
      db.animals = db.animals.filter(a => a.user_id !== id);
      db.keepers = db.keepers.filter(k => k.user_id !== id);
      db.plaques.forEach(p => { if (p.owner_user_id === id) { p.owner_user_id = null; p.claimed_at = null; } });
      return ok({});
    }
    if (u.pathname === "/rest/v1/plaque_groups") return ok(db.groups.filter(g => g.slug === eqv(q, "slug")));
    if (u.pathname === "/rest/v1/plaque_scans") return ok(null, 201);
    if (u.pathname === "/rest/v1/plaques") {
      const hit = db.plaques.filter(p => p.code === eqv(q, "code"));
      if (m === "GET") return ok(hit);
      if (m === "PATCH") {
        const free = q.get("owner_user_id") === "is.null" ? hit.filter(p => !p.owner_user_id) : hit;
        free.forEach(p => Object.assign(p, body));
        return ok(free);
      }
    }
    if (u.pathname === "/rest/v1/keepers") {
      if (m === "POST") { if (!db.keepers.find(k => k.user_id === body.user_id)) db.keepers.push({ user_id: body.user_id, display_name: null, marketing_consent: false, consent_at: null }); return ok(null, 201); }
      const mine = db.keepers.filter(k => k.user_id === eqv(q, "user_id"));
      if (m === "GET") return ok(mine);
      if (m === "PATCH") { mine.forEach(k => Object.assign(k, body)); return ok(null, 204); }
    }
    if (u.pathname === "/rest/v1/animals") {
      const match = (a) => (!eqv(q, "user_id") || a.user_id === eqv(q, "user_id")) && (!eqv(q, "id") || a.id === eqv(q, "id")) && (!eqv(q, "plaque_code") || a.plaque_code === eqv(q, "plaque_code"))
        && (q.get("plaque_code") !== "is.null" || !a.plaque_code);
      if (m === "GET") return ok(db.animals.filter(match));
      if (m === "POST") {
        if (body.plaque_code && db.animals.some(a => a.plaque_code === body.plaque_code)) return { ok: false, status: 409, json: async () => ({}) };
        const a = { id: `0000000${++n}-0000-4000-8000-000000000000`.slice(-36), name: null, plaque_code: null, created_at: `2026-12-20T00:00:0${n}Z`, ...body };
        db.animals.push(a); return ok([a], 201);
      }
      if (m === "PATCH") { const hit = db.animals.filter(match); hit.forEach(a => Object.assign(a, body)); return ok(hit); }
      if (m === "DELETE") { const hit = db.animals.filter(match); db.animals = db.animals.filter(a => !hit.includes(a)); return ok(hit); }
    }
    return { ok: false, status: 404, json: async () => null };
  });
  return { db, fetchImpl };
};

const mockRes = () => {
  const r = { headers: {}, statusCode: 200, body: undefined };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.send = (b) => { r.body = b; return r; };
  return r;
};
let ipN = 0;
let cookieHeader;
beforeAll(async () => { cookieHeader = `${gate.COOKIE}=${await gate.signToken({ testerId: "t", exp: gate.nowSec() + 3600 }, SECRET)}`; });
beforeEach(() => K.clearKeeperCache());
const run = async (sb, { method = "GET", query = {}, token, body, headers = {}, env = ENV } = {}) => {
  const res = mockRes();
  const h = { "x-forwarded-for": `10.30.${Math.floor(ipN / 250)}.${ipN++ % 250}`, cookie: cookieHeader, ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers };
  await plaque({ method, query, body, headers: h }, res, { env, fetchImpl: sb.fetchImpl, waitUntil: null });
  return res;
};

const GROUP = { slug: "bearded-dragon", name: "Bearded Dragon", species: ["central-bearded-dragon", "eastern-bearded-dragon", "pygmy-bearded-dragon"] };
let HASH;
beforeAll(async () => { HASH = await C.hashClaimCode("NXZN-UW7C", { iterations: 10000 }); });
const world = () => fakeSupabase({
  groups: [GROUP],
  plaques: [
    { code: "AB2C", species: "pygmy-bearded-dragon", claim_code_hash: HASH },
    { code: "GR2P", group_slug: "bearded-dragon", claim_code_hash: HASH },
    { code: "NP2C", species: "carpet-python" },
  ],
});

describe("claim codes", () => {
  test("format, normalising and the slow hash", async () => {
    expect(C.normaliseClaimCode(" nxzn-uw7c ")).toBe("NXZNUW7C");
    expect(C.normaliseClaimCode("NXZN UW7C")).toBe("NXZNUW7C");
    for (const bad of ["NXZN-UW7", "NXZN-UW70", "OXZN-UW7C", "", null]) expect(C.normaliseClaimCode(bad)).toBe("");
    expect(C.formatClaimCode("NXZNUW7C")).toBe("NXZN-UW7C");
    expect(HASH).toMatch(/^pbkdf2-sha256\$10000\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
    expect(HASH).not.toContain("NXZN");
    expect(await C.verifyClaimCode("nxzn uw7c", HASH)).toBe(true);
    expect(await C.verifyClaimCode("NXZN-UW7D", HASH)).toBe(false);
    expect(await C.verifyClaimCode("NXZN-UW7C", "plain")).toBe(false);
    const again = await C.hashClaimCode("NXZN-UW7C", { iterations: 10000 });
    expect(again).not.toBe(HASH); // salted
    let i = 0;
    expect(C.newClaimCode(() => i++ % 31)).toMatch(/^[2-9A-Z]{8}$/);
  });
});

describe("signing in", () => {
  test("no token, a bad token or an unconfirmed email: 401, and no data is read", async () => {
    for (const token of [undefined, "junk", "a.b.nobody", "a.b.unconfirmed"]) {
      const sb = world();
      const res = await run(sb, { query: { scope: "account" }, token });
      expect(res.statusCode).toBe(401);
      expect(sb.fetchImpl.mock.calls.some(([u]) => String(u).includes("/rest/v1/"))).toBe(false);
    }
  });

  test("still behind the pre-launch gate: a valid login without a tester pass gets 401", async () => {
    const res = await run(world(), { query: { scope: "account" }, token: "a.b.alice", headers: { cookie: "" } });
    expect(res.statusCode).toBe(401);
  });
});

describe("account", () => {
  test("first load creates the keeper; news opt-in is off until ticked", async () => {
    const sb = world();
    const r = await run(sb, { query: { scope: "account" }, token: "a.b.alice" });
    expect(r.statusCode).toBe(200);
    expect(r.body).toEqual({ account: { email: "alice@example.com", displayName: null, marketingConsent: false }, animals: [] });
    const on = await run(sb, { method: "POST", query: { scope: "account" }, token: "a.b.alice", body: { marketingConsent: true } });
    expect(on.body.account.marketingConsent).toBe(true);
    expect(Number.isNaN(Date.parse(sb.db.keepers[0].consent_at))).toBe(false);
    await run(sb, { method: "POST", query: { scope: "account" }, token: "a.b.alice", body: { marketingConsent: false } });
    expect(sb.db.keepers[0]).toMatchObject({ marketing_consent: false, consent_at: null });
    expect((await run(sb, { method: "POST", query: { scope: "account" }, token: "a.b.alice", body: { marketingConsent: "yes" } })).statusCode).toBe(400);
  });

  test("deleting needs DELETE typed, then removes the login, animals and plaque ownership", async () => {
    const sb = world();
    await run(sb, { method: "POST", query: { scope: "claim" }, token: "a.b.alice", body: { code: "AB2C", claimCode: "NXZN-UW7C" } });
    expect((await run(sb, { method: "DELETE", query: { scope: "account" }, token: "a.b.alice", body: {} })).statusCode).toBe(400);
    const r = await run(sb, { method: "DELETE", query: { scope: "account" }, token: "a.b.alice", body: { confirm: "DELETE" } });
    expect(r.statusCode).toBe(200);
    expect(sb.db.deletedUsers).toEqual([ALICE.id]);
    expect(sb.db.animals).toEqual([]);
    expect(sb.db.plaques.find(p => p.code === "AB2C").owner_user_id).toBeNull();
  });
});

describe("My animals", () => {
  test("add, rename and remove, only ever your own", async () => {
    const sb = world();
    const add = await run(sb, { method: "POST", query: { scope: "animals" }, token: "a.b.alice", body: { species: "woma-python", name: "  Wally  " } });
    expect(add.statusCode).toBe(200);
    expect(add.body.animal).toMatchObject({ species: "woma-python", name: "Wally", plaque: null });
    const id = add.body.animal.id;
    expect(sb.db.animals[0].user_id).toBe(ALICE.id);
    const ren = await run(sb, { method: "PATCH", query: { scope: "animals" }, token: "a.b.alice", body: { id, name: "Wal" } });
    expect(ren.body.animal.name).toBe("Wal");
    // Bob can't touch Alice's animal.
    expect((await run(sb, { method: "PATCH", query: { scope: "animals" }, token: "a.b.bob", body: { id, name: "Mine" } })).statusCode).toBe(404);
    expect((await run(sb, { method: "DELETE", query: { scope: "animals" }, token: "a.b.bob", body: { id } })).statusCode).toBe(404);
    expect(sb.db.animals[0].name).toBe("Wal");
    expect((await run(sb, { method: "DELETE", query: { scope: "animals" }, token: "a.b.alice", body: { id } })).statusCode).toBe(200);
    expect(sb.db.animals).toEqual([]);
  });

  test("refusals: unknown or exotic species, long names, bad ids, non-JSON, unparseable bodies", async () => {
    const sb = world();
    const bad = [
      [{ method: "POST", body: { species: "leopard-gecko" } }, 400],
      [{ method: "POST", body: { species: "woma-python", name: "x".repeat(41) } }, 400],
      [{ method: "POST", body: { species: "woma-python", name: 7 } }, 400],
      [{ method: "PATCH", body: { id: "nope", name: "x" } }, 400],
      [{ method: "DELETE", body: { id: "'; drop table" } }, 400],
    ];
    for (const [r, status] of bad) expect((await run(sb, { ...r, query: { scope: "animals" }, token: "a.b.alice" })).statusCode).toBe(status);
    expect((await run(sb, { method: "POST", query: { scope: "animals" }, token: "a.b.alice", body: { species: "woma-python" }, headers: { "content-type": "text/plain" } })).statusCode).toBe(415);
    const res = mockRes();
    const req = { method: "POST", query: { scope: "animals" }, headers: { "content-type": "application/json", authorization: "Bearer a.b.alice", cookie: cookieHeader, "x-forwarded-for": "10.99.0.1" } };
    Object.defineProperty(req, "body", { get() { throw new Error("Invalid JSON"); } });
    await plaque(req, res, { env: ENV, fetchImpl: sb.fetchImpl, waitUntil: null });
    expect(res.statusCode).toBe(400);
    expect(sb.db.animals).toEqual([]);
  });

  test("a name is cleaned of control characters and angle brackets", () => {
    expect(K.cleanName(" Spi<ke>\u0007 ")).toEqual({ ok: true, value: "Spike" });
    expect(K.cleanName("   ")).toEqual({ ok: true, value: null });
  });
});

describe("registering a plaque", () => {
  test("signed out: 401; wrong claim code: 403 and nothing changes", async () => {
    const sb = world();
    expect((await run(sb, { method: "POST", query: { scope: "claim" }, body: { code: "AB2C", claimCode: "NXZN-UW7C" } })).statusCode).toBe(401);
    const wrong = await run(sb, { method: "POST", query: { scope: "claim" }, token: "a.b.alice", body: { code: "AB2C", claimCode: "NXZN-UW7D" } });
    expect(wrong.statusCode).toBe(403);
    expect(sb.db.plaques.find(p => p.code === "AB2C").owner_user_id).toBeNull();
    expect(sb.db.animals).toEqual([]);
  });

  test("the right code (any case): owner set, the animal added with the plaque's species; the page then says it's yours", async () => {
    const sb = world();
    const r = await run(sb, { method: "POST", query: { scope: "claim" }, token: "a.b.alice", body: { code: "ab2c", claimCode: "nxzn uw7c", name: "Spike", species: "central-bearded-dragon" } });
    expect(r.statusCode).toBe(200);
    // A species plaque is that species, whatever the app sent.
    expect(r.body.animal).toMatchObject({ species: "pygmy-bearded-dragon", name: "Spike", plaque: "AB2C" });
    expect(sb.db.plaques.find(p => p.code === "AB2C").owner_user_id).toBe(ALICE.id);
    const page = await run(sb, { query: { code: "AB2C" }, token: "a.b.alice" });
    expect(page.body.plaque).toMatchObject({ code: "AB2C", species: ["pygmy-bearded-dragon"], claimable: true, yours: true, animal: { name: "Spike" } });
    // Anyone else sees nothing about who owns it.
    const other = await run(sb, { query: { code: "AB2C" }, token: "a.b.bob" });
    expect(other.body.plaque).toMatchObject({ yours: false, animal: null });
    const anon = await run(sb, { query: { code: "AB2C" } });
    expect(anon.body.plaque).toMatchObject({ yours: false, animal: null });
    // Registering again changes nothing.
    const again = await run(sb, { method: "POST", query: { scope: "claim" }, token: "a.b.alice", body: { code: "AB2C", claimCode: "NXZN-UW7C" } });
    expect(again.statusCode).toBe(200);
    expect(sb.db.animals).toHaveLength(1);
  });

  test("one owner: a second keeper with the right code is turned away", async () => {
    const sb = world();
    await run(sb, { method: "POST", query: { scope: "claim" }, token: "a.b.alice", body: { code: "AB2C", claimCode: "NXZN-UW7C" } });
    const bob = await run(sb, { method: "POST", query: { scope: "claim" }, token: "a.b.bob", body: { code: "AB2C", claimCode: "NXZN-UW7C" } });
    expect(bob.statusCode).toBe(409);
    expect(sb.db.plaques.find(p => p.code === "AB2C").owner_user_id).toBe(ALICE.id);
    expect(sb.db.animals.every(a => a.user_id === ALICE.id)).toBe(true);
  });

  test("the owner can add a removed plaque back without the claim code", async () => {
    const sb = world();
    const first = await run(sb, { method: "POST", query: { scope: "claim" }, token: "a.b.alice", body: { code: "AB2C", claimCode: "NXZN-UW7C" } });
    await run(sb, { method: "DELETE", query: { scope: "animals" }, token: "a.b.alice", body: { id: first.body.animal.id } });
    const back = await run(sb, { method: "POST", query: { scope: "claim" }, token: "a.b.alice", body: { code: "AB2C" } });
    expect(back.statusCode).toBe(200);
    expect(back.body.animal.plaque).toBe("AB2C");
  });

  test("a group plaque needs one of its species; a plaque without a claim code can't be registered online", async () => {
    const sb = world();
    expect((await run(sb, { method: "POST", query: { scope: "claim" }, token: "a.b.alice", body: { code: "GR2P", claimCode: "NXZN-UW7C" } })).statusCode).toBe(400);
    expect((await run(sb, { method: "POST", query: { scope: "claim" }, token: "a.b.alice", body: { code: "GR2P", claimCode: "NXZN-UW7C", species: "carpet-python" } })).statusCode).toBe(400);
    const ok = await run(sb, { method: "POST", query: { scope: "claim" }, token: "a.b.alice", body: { code: "GR2P", claimCode: "NXZN-UW7C", species: "eastern-bearded-dragon" } });
    expect(ok.body.animal.species).toBe("eastern-bearded-dragon");
    expect((await run(sb, { method: "POST", query: { scope: "claim" }, token: "a.b.alice", body: { code: "NP2C", claimCode: "NXZN-UW7C" } })).statusCode).toBe(409);
    expect((await run(sb, { method: "POST", query: { scope: "claim" }, token: "a.b.alice", body: { code: "ZZZZ", claimCode: "NXZN-UW7C" } })).statusCode).toBe(404);
  });

  test("a plaque's animal keeps the plaque's species; other animals can change", async () => {
    const sb = world();
    const c = await run(sb, { method: "POST", query: { scope: "claim" }, token: "a.b.alice", body: { code: "AB2C", claimCode: "NXZN-UW7C" } });
    expect((await run(sb, { method: "PATCH", query: { scope: "animals" }, token: "a.b.alice", body: { id: c.body.animal.id, species: "woma-python" } })).statusCode).toBe(404);
    expect(sb.db.animals[0].species).toBe("pygmy-bearded-dragon");
    expect((await run(sb, { method: "PATCH", query: { scope: "animals" }, token: "a.b.alice", body: { id: c.body.animal.id, name: "Spike" } })).statusCode).toBe(200);
  });

  test("a keeper with a full list doesn't take the plaque", async () => {
    const sb = world();
    for (let i = 0; i < K.MAX_ANIMALS; i++) sb.db.animals.push({ id: `f${i}`, user_id: ALICE.id, species: "woma-python", plaque_code: null, created_at: "2026" });
    const r = await run(sb, { method: "POST", query: { scope: "claim" }, token: "a.b.alice", body: { code: "AB2C", claimCode: "NXZN-UW7C" } });
    expect(r.statusCode).toBe(400);
    expect(sb.db.plaques.find(p => p.code === "AB2C").owner_user_id).toBeNull();
  });

  test("a double tap by the owner isn't reported as someone else's plaque", async () => {
    const sb = world();
    // The first request has taken the plaque but not yet added the animal.
    sb.db.plaques.find(p => p.code === "AB2C").owner_user_id = ALICE.id;
    const realTake = K.takeOwnership;
    const r = await run(sb, { method: "POST", query: { scope: "claim" }, token: "a.b.alice", body: { code: "AB2C", claimCode: "NXZN-UW7C" } });
    expect(realTake).toBe(K.takeOwnership);
    expect(r.statusCode).toBe(200);
    expect(sb.db.animals).toHaveLength(1);
  });

  test("the plaque page still loads, as signed out, when the account service is down", async () => {
    const sb = world();
    const base = sb.fetchImpl;
    const down = { fetchImpl: jest.fn(async (url, init) => (String(url).includes("/auth/v1/user") ? Promise.reject(new Error("down")) : base(url, init))) };
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    const page = await run(down, { query: { code: "AB2C" }, token: "a.b.alice" });
    err.mockRestore();
    expect(page.statusCode).toBe(200);
    expect(page.body.plaque.yours).toBe(false);
  });

  test("wrong claim codes are limited per keeper (right ones aren't)", async () => {
    const sb = world();
    const codes = [];
    for (let i = 0; i < 12; i++) codes.push((await run(sb, { method: "POST", query: { scope: "claim" }, token: "a.b.bob", body: { code: "AB2C", claimCode: "2222-2222" } })).statusCode);
    expect(codes.slice(0, 10).every(c => c === 403)).toBe(true);
    expect(codes[11]).toBe(429);
  });
});
