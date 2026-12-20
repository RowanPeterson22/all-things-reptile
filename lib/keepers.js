// ─── Keeper accounts, My animals and plaque claims (server) ───────
// D7 step 1 (Rowan, 20 Dec 2026). Logins are Supabase Auth users: the app
// signs in with the publishable key (email code or link, or a passkey) and
// sends its access token to /api/plaque as "Authorization: Bearer <token>".
// This module checks that token with Supabase Auth and then reads and writes
// keepers, animals and plaque ownership with the secret key. The tables stay
// closed to clients (RLS, no grants), so a keeper can only ever touch their
// own rows through these functions, which always filter by the verified user.
//
// Logging: status codes only. Never log tokens, emails or claim codes.

const crypto = require("crypto");
const SNAPSHOT = require("../src/data/speciesContent.json");

const SPECIES = new Set(SNAPSHOT.map(d => d.slug));
const MAX_ANIMALS = 200;
const TOKEN_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class KeeperError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const call = async (cfg, path, init, fetchImpl, what) => {
  const doFetch = fetchImpl || globalThis.fetch;
  let res;
  try {
    res = await doFetch(`${cfg.url}${path}`, { ...init, headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, ...(init.headers || {}) } });
  } catch (e) {
    console.error(`keepers: ${what} network error`);
    throw new KeeperError(502, "Couldn't reach the account service. Try again.");
  }
  if (!res.ok) {
    console.error(`keepers: ${what} returned ${res.status}`);
    throw new KeeperError(502, "The account service had a problem. Try again.");
  }
  return res;
};
const json = async (res) => res.json().catch(() => null);
const rows = async (res) => { const d = await json(res); return Array.isArray(d) ? d : []; };
const get = (cfg, path, fetchImpl, what) => call(cfg, path, { method: "GET", headers: { Accept: "application/json" } }, fetchImpl, what);
const send = (cfg, method, path, body, fetchImpl, what, prefer = "return=representation") =>
  call(cfg, path, { method, headers: { "Content-Type": "application/json", Accept: "application/json", Prefer: prefer }, body: body === undefined ? undefined : JSON.stringify(body) }, fetchImpl, what);

// ── Who is calling ──
// Verified tokens are cached briefly so each request doesn't cost a round
// trip. A signed-out, banned or deleted keeper can keep using a token for up
// to CACHE_MS on an instance that already checked it; a deleted keeper's
// writes fail anyway (their rows reference auth.users).
const CACHE_MS = 60 * 1000;
const tokenCache = new Map(); // sha256(token) → { at, user }
const clearKeeperCache = () => tokenCache.clear();

const bearer = (req) => {
  const h = req && req.headers ? req.headers.authorization || req.headers.Authorization : "";
  const m = typeof h === "string" ? /^Bearer\s+(\S+)$/i.exec(h.trim()) : null;
  return m && m[1].length <= 4096 && TOKEN_RE.test(m[1]) ? m[1] : "";
};

// → { id, email } for a signed-in keeper with a confirmed email, or null.
const verifyKeeper = async (cfg, req, fetchImpl) => {
  const token = bearer(req);
  if (!token) return null;
  const k = crypto.createHash("sha256").update(token).digest("hex");
  const hit = tokenCache.get(k);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.user;
  const doFetch = fetchImpl || globalThis.fetch;
  let res;
  try {
    res = await doFetch(`${cfg.url}/auth/v1/user`, { method: "GET", headers: { apikey: cfg.key, Authorization: `Bearer ${token}`, Accept: "application/json" } });
  } catch (e) {
    console.error("keepers: auth check network error");
    throw new KeeperError(502, "Couldn't reach the account service. Try again.");
  }
  if (res.status === 401 || res.status === 403) { tokenCache.delete(k); return null; }
  if (!res.ok) {
    console.error(`keepers: auth check returned ${res.status}`);
    throw new KeeperError(502, "The account service had a problem. Try again.");
  }
  const u = await json(res);
  if (!u || typeof u.id !== "string" || !UUID_RE.test(u.id) || !u.email_confirmed_at) return null;
  if (u.banned_until && Date.parse(u.banned_until) > Date.now()) return null;
  const user = { id: u.id, email: typeof u.email === "string" ? u.email : "" };
  if (tokenCache.size > 2000) tokenCache.clear();
  tokenCache.set(k, { at: Date.now(), user });
  return user;
};

// ── Input checks (pure) ──
const cleanName = (v) => {
  if (v === undefined || v === null) return { ok: true, value: null };
  if (typeof v !== "string") return { ok: false };
  const s = v.replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim();
  if (!s) return { ok: true, value: null };
  return s.length <= 40 ? { ok: true, value: s } : { ok: false, error: "Names can be up to 40 characters." };
};
const validSpecies = (v) => typeof v === "string" && SPECIES.has(v);

// ── Keeper settings ──
const animalOut = (a) => ({ id: a.id, species: a.species, name: a.name || null, plaque: a.plaque_code || null, createdAt: a.created_at });

const ensureKeeper = async (cfg, userId, fetchImpl) => {
  await send(cfg, "POST", "/rest/v1/keepers?on_conflict=user_id", { user_id: userId }, fetchImpl, "keeper upsert", "resolution=ignore-duplicates,return=minimal");
};

const getAccount = async (cfg, user, fetchImpl) => {
  await ensureKeeper(cfg, user.id, fetchImpl);
  const id = encodeURIComponent(user.id);
  const [k] = await rows(await get(cfg, `/rest/v1/keepers?select=display_name,marketing_consent&user_id=eq.${id}&limit=1`, fetchImpl, "keeper read"));
  const animals = await rows(await get(cfg, `/rest/v1/animals?select=id,species,name,plaque_code,created_at&user_id=eq.${id}&order=created_at.asc&limit=${MAX_ANIMALS}`, fetchImpl, "animals read"));
  return {
    account: { email: user.email, displayName: (k && k.display_name) || null, marketingConsent: Boolean(k && k.marketing_consent) },
    animals: animals.map(animalOut),
  };
};

const updateAccount = async (cfg, user, body, fetchImpl) => {
  const patch = {};
  if (body.marketingConsent !== undefined) {
    if (typeof body.marketingConsent !== "boolean") throw new KeeperError(400, "Something went wrong. Try again.");
    patch.marketing_consent = body.marketingConsent;
    patch.consent_at = body.marketingConsent ? new Date().toISOString() : null; // the trigger keeps the first time
  }
  if (body.displayName !== undefined) {
    const n = cleanName(body.displayName);
    if (!n.ok) throw new KeeperError(400, n.error || "That name won't work.");
    patch.display_name = n.value;
  }
  if (!Object.keys(patch).length) throw new KeeperError(400, "Nothing to change.");
  await ensureKeeper(cfg, user.id, fetchImpl);
  await send(cfg, "PATCH", `/rest/v1/keepers?user_id=eq.${encodeURIComponent(user.id)}`, patch, fetchImpl, "keeper update", "return=minimal");
};

// Deletes the login itself; keepers and animals go with it (foreign keys),
// and their plaques become claimable again.
const deleteAccount = async (cfg, user, fetchImpl) => {
  await call(cfg, `/auth/v1/admin/users/${encodeURIComponent(user.id)}`, { method: "DELETE" }, fetchImpl, "account delete");
  clearKeeperCache();
};

// ── My animals ──
const countAnimals = async (cfg, userId, fetchImpl) =>
  (await rows(await get(cfg, `/rest/v1/animals?select=id&user_id=eq.${encodeURIComponent(userId)}&limit=${MAX_ANIMALS + 1}`, fetchImpl, "animals count"))).length;

const insertAnimal = async (cfg, row, fetchImpl) => {
  const [a] = await rows(await send(cfg, "POST", "/rest/v1/animals", row, fetchImpl, "animal insert"));
  if (!a) throw new KeeperError(502, "The account service had a problem. Try again.");
  return animalOut(a);
};

const addAnimal = async (cfg, user, body, fetchImpl) => {
  if (!validSpecies(body.species)) throw new KeeperError(400, "Choose a species.");
  const n = cleanName(body.name);
  if (!n.ok) throw new KeeperError(400, n.error || "That name won't work.");
  if (await countAnimals(cfg, user.id, fetchImpl) >= MAX_ANIMALS) throw new KeeperError(400, `You can keep up to ${MAX_ANIMALS} animals here.`);
  return insertAnimal(cfg, { user_id: user.id, species: body.species, name: n.value }, fetchImpl);
};

const editAnimal = async (cfg, user, body, fetchImpl) => {
  if (typeof body.id !== "string" || !UUID_RE.test(body.id)) throw new KeeperError(400, "Something went wrong. Try again.");
  const patch = {};
  if (body.name !== undefined) {
    const n = cleanName(body.name);
    if (!n.ok) throw new KeeperError(400, n.error || "That name won't work.");
    patch.name = n.value;
  }
  if (body.species !== undefined) {
    if (!validSpecies(body.species)) throw new KeeperError(400, "Choose a species.");
    patch.species = body.species;
  }
  if (!Object.keys(patch).length) throw new KeeperError(400, "Nothing to change.");
  // A plaque's animal keeps the plaque's species: only animals without a plaque can change species.
  const filter = `id=eq.${body.id}&user_id=eq.${encodeURIComponent(user.id)}${patch.species ? "&plaque_code=is.null" : ""}`;
  const [a] = await rows(await send(cfg, "PATCH", `/rest/v1/animals?${filter}`, patch, fetchImpl, "animal update"));
  if (!a) throw new KeeperError(404, "We couldn't find that animal.");
  return animalOut(a);
};

// Removing an animal keeps the plaque theirs: they can link it again by
// registering the plaque (no claim code needed for its owner).
const removeAnimal = async (cfg, user, body, fetchImpl) => {
  if (typeof body.id !== "string" || !UUID_RE.test(body.id)) throw new KeeperError(400, "Something went wrong. Try again.");
  const gone = await rows(await send(cfg, "DELETE", `/rest/v1/animals?id=eq.${body.id}&user_id=eq.${encodeURIComponent(user.id)}`, undefined, fetchImpl, "animal delete"));
  if (!gone.length) throw new KeeperError(404, "We couldn't find that animal.");
};

// ── Plaque ownership ──
const plaqueForClaim = async (cfg, code, fetchImpl) => {
  const [p] = await rows(await get(cfg, `/rest/v1/plaques?select=code,group_slug,status,claim_code_hash,owner_user_id&code=eq.${encodeURIComponent(code)}&limit=1`, fetchImpl, "plaque claim lookup"));
  return p && p.status === "active" ? p : null;
};

// Take ownership only if nobody has it yet (two keepers racing: one wins).
const takeOwnership = async (cfg, code, userId, fetchImpl) => {
  const got = await rows(await send(cfg, "PATCH", `/rest/v1/plaques?code=eq.${encodeURIComponent(code)}&owner_user_id=is.null`,
    { owner_user_id: userId, claimed_at: new Date().toISOString() }, fetchImpl, "plaque claim"));
  return got.length === 1;
};

const animalForPlaque = async (cfg, userId, code, fetchImpl) => {
  const [a] = await rows(await get(cfg, `/rest/v1/animals?select=id,species,name,plaque_code,created_at&user_id=eq.${encodeURIComponent(userId)}&plaque_code=eq.${encodeURIComponent(code)}&limit=1`, fetchImpl, "plaque animal lookup"));
  return a ? animalOut(a) : null;
};

module.exports = {
  MAX_ANIMALS, SPECIES, KeeperError, bearer, verifyKeeper, clearKeeperCache, cleanName, validSpecies,
  getAccount, updateAccount, deleteAccount, addAnimal, editAnimal, removeAnimal, countAnimals, insertAnimal,
  plaqueForClaim, takeOwnership, animalForPlaque,
};
