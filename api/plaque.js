// ─── /api/plaque (QR plaques, keeper accounts, My animals) ────────
// One function for plaques and the keeper features built on them (the
// project is near Vercel Hobby's function cap: this is the 10th of 12, and
// accounts extend it rather than adding an 11th).
//
//   GET ?scan=RAW[&src=app]  A plaque scan. middleware.js rewrites every
//                            request on atr.pet / www.atr.pet here (before the
//                            pre-launch gate), RAW being the path. Looks the
//                            code up case-insensitively, logs the scan and 302s
//                            to the plaque's override destination, else its
//                            own page in the app (/plaque/CODE).
//                            atr.pet/ goes to the store. An unknown or retired
//                            code gets a small friendly page (404) linking to
//                            allthingsreptile.com.au. Never cached, so every
//                            scan counts and a destination change is instant.
//   GET ?group=<slug>        { group: { slug, name, species } } for the group
//                            page.
//   GET ?code=XXXX           { plaque: { code, name, species: [slugs], claimable,
//                            yours, animal } } for the plaque's page; 404 for
//                            an unknown or retired code. A species plaque has
//                            one species, a group plaque its group's.
//   POST ?scope=claim        Registers the plaque to the signed-in keeper (claim
//                            code from the packaging) and adds it to My animals.
//   ?scope=account           GET / POST / DELETE the keeper's account.
//   ?scope=animals           POST / PATCH / DELETE My animals.
// Keeper calls need "Authorization: Bearer <Supabase access token>" from an
// ATR login with a confirmed email (lib/keepers.js); the tables stay closed
// to clients.
//
// Every call but the scan follows the app's pre-launch rule
// (lib/speciesContent.js contentAccess): a valid atr_gate cookie or tester
// code, else 401, until ATR_PUBLIC=true. The scan redirect is open: it only
// ever sends people to our own sites, and the app behind it is still gated.
//
// Privacy: scans keep no IP address and no user agent (lib/plaques.js).
// Never log emails, codes or headers.

const { waitUntil } = require("@vercel/functions");
const { supabaseConfig } = require("../lib/supabase");
const { makeRateLimiter, clientIp } = require("../lib/rateLimit");
const { contentAccess } = require("../lib/speciesContent");
const { normaliseCode } = require("../lib/plaqueCode");
const P = require("../lib/plaques");
const K = require("../lib/keepers");
const { verifyClaimCode } = require("../lib/claimCode");

// Scans: generous (an expo crowd can share one address), just enough to slow
// someone walking the code space. Registration: tight.
const scanLimited = makeRateLimiter({ windowMs: 60 * 1000, max: 60 });
// Lookups: every scan lands on the plaque's page, which looks the plaque up,
// so an expo crowd behind one address needs room. Counted after the gate.
const lookupLimited = makeRateLimiter({ windowMs: 60 * 1000, max: 120 });
// Counted only once a request has passed the gate, so an expo crowd behind one
// address (venue Wi-Fi, carrier NAT) isn't locked out by others' failed tries.
// Claims: generous per request (a keeper may register a dozen plaques after
// the expo, and a crowd can share one address), but only 10 wrong claim codes
// a minute per keeper. 31^8 claim codes make guessing pointless anyway.
const claimLimited = makeRateLimiter({ windowMs: 60 * 1000, max: 200 });
const claimUserLimited = makeRateLimiter({ windowMs: 60 * 1000, max: 40 });
const BAD_WINDOW_MS = 60 * 1000;
const BAD_MAX = 10;
const badTries = new Map(); // key → [times of wrong claim codes]
const recentBad = (key) => (badTries.get(key) || []).filter(t => Date.now() - t < BAD_WINDOW_MS);
const tooManyBad = (keys) => keys.some(k => recentBad(k).length >= BAD_MAX);
const noteBad = (keys) => {
  if (badTries.size > 5000) badTries.clear();
  for (const k of keys) badTries.set(k, [...recentBad(k), Date.now()]);
};
const writeLimited = makeRateLimiter({ windowMs: 60 * 1000, max: 60 });

const page = (res, status, kind) => {
  for (const [k, v] of Object.entries(P.PAGE_HEADERS)) res.setHeader(k, v);
  return res.status(status).send(P.notFoundPage(kind));
};

// Runs after the response where the platform allows it (waitUntil), so the
// redirect isn't held up by the insert. With no wait function (the tests) it's
// awaited; outside Vercel, @vercel/functions' waitUntil is a no-op and the
// already-started insert simply finishes on its own.
const background = async (p, wait = waitUntil) => {
  const safe = p.catch(() => { /* logged in lib/plaques.js; a lost scan never blocks the redirect */ });
  try { if (typeof wait === "function") { wait(safe); return; } } catch (e) { /* no request context */ }
  await safe;
};

// GET ?scan=
const scan = async (req, res, deps) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Referrer-Policy", "no-referrer");
  // Only GET and HEAD are scans. HEAD (link unfurlers, some QR apps) gets the
  // redirect but isn't counted.
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return page(res, 405, "unknown");
  }
  const raw = typeof req.query.scan === "string" ? req.query.scan : "";
  if (raw.replace(/\//g, "").trim() === "") {
    res.setHeader("Location", P.STORE_ORIGIN);
    return res.status(302).send("");
  }
  if (scanLimited(clientIp(req))) return page(res, 429, "unavailable");
  const code = normaliseCode(raw);
  if (!code) return page(res, 404, "unknown");
  const cfg = supabaseConfig(deps.env);
  if (!cfg) return page(res, 503, "unavailable");
  let plaque;
  try {
    plaque = await P.findPlaque(cfg, code, deps.fetchImpl);
  } catch (e) {
    return page(res, 503, "unavailable");
  }
  if (!plaque) return page(res, 404, "unknown");

  const destination = P.destinationFor(plaque, deps.env);
  const details = {
    code: plaque.code,
    ...P.geoFrom(req.headers),
    device: P.deviceFrom(req.headers && req.headers["user-agent"]),
    source: P.sourceFrom(req.query.src),
    destination,
  };
  // Bots and HEAD requests don't count as scans.
  if (req.method === "GET" && details.device !== "bot") await background(P.recordScan(cfg, details, deps.fetchImpl), deps.waitUntil);
  res.setHeader("Location", destination);
  return res.status(302).send("");
};

// Shared by the gated calls: the pre-launch rule, then Supabase.
const gated = async (req, res, deps) => {
  res.setHeader("Cache-Control", "no-store");
  const access = await contentAccess(req, { env: deps.env, fetchImpl: deps.fetchImpl });
  if (!access.ok) { res.status(access.status).json({ error: access.error || "Not available." }); return null; }
  const cfg = supabaseConfig(deps.env);
  if (!cfg) { res.status(503).json({ error: "Plaques aren't set up yet." }); return null; }
  return cfg;
};

// GET ?group= / ?code=
// ?code also says whether the signed-in keeper (if any) already owns it, with
// the animal it's linked to. It never says whether someone else does: that
// only comes out once a correct claim code is entered.
const lookup = async (req, res, deps) => {
  const cfg = await gated(req, res, deps);
  if (!cfg) return undefined;
  if (lookupLimited(clientIp(req))) return res.status(429).json({ error: "Too many tries. Wait a minute." });
  try {
    if (req.query.group !== undefined) {
      const group = await P.findGroup(cfg, String(req.query.group), deps.fetchImpl);
      return group ? res.status(200).json({ group }) : res.status(404).json({ error: "No such group." });
    }
    const plaque = await P.findPlaque(cfg, String(req.query.code), deps.fetchImpl);
    const view = plaque && await P.plaqueView(cfg, plaque, deps.fetchImpl);
    if (!view) return res.status(404).json({ error: "We couldn't find that plaque." });
    // If the account service is down, show the plaque as if signed out.
    const user = K.bearer(req) ? await K.verifyKeeper(cfg, req, deps.fetchImpl).catch(() => null) : null;
    const yours = Boolean(user && plaque.owner === user.id);
    const animal = yours ? await K.animalForPlaque(cfg, user.id, plaque.code, deps.fetchImpl) : null;
    return res.status(200).json({ plaque: { ...view, claimable: plaque.claimable, yours, animal } });
  } catch (e) {
    return fail(res, e);
  }
};

const fail = (res, e) => {
  const known = e instanceof P.PlaqueError || e instanceof K.KeeperError;
  if (!known) console.error("plaque: unexpected error");
  return res.status(known ? e.status : 500).json({ error: known ? e.message : "Something went wrong." });
};

// Writes: JSON only (a cross-site form can't send it without a CORS preflight
// we never answer, and every write also needs the keeper's bearer token).
const readBody = (req, res) => {
  if (!/^application\/json\b/i.test((req.headers && req.headers["content-type"]) || "")) { res.status(415).json({ error: "Send a JSON body." }); return null; }
  let body;
  try { body = req.body; } catch (e) { res.status(400).json({ error: "Send a JSON body." }); return null; }
  return body && typeof body === "object" && !Array.isArray(body) ? body : {};
};

// The pre-launch rule, then a signed-in keeper with a confirmed email.
const keeper = async (req, res, deps) => {
  const cfg = await gated(req, res, deps);
  if (!cfg) return null;
  try {
    const user = await K.verifyKeeper(cfg, req, deps.fetchImpl);
    if (!user) { res.status(401).json({ error: "Sign in to your ATR account first." }); return null; }
    return { cfg, user };
  } catch (e) { fail(res, e); return null; }
};

// POST ?scope=claim { code, claimCode, species?, name? }
// Registers a plaque to the signed-in keeper and adds it to My animals. Its
// owner needs no claim code (e.g. re-adding it after removing the animal).
const claim = async (req, res, deps) => {
  const body = readBody(req, res);
  if (!body) return undefined;
  const k = await keeper(req, res, deps);
  if (!k) return undefined;
  if (claimLimited(clientIp(req)) || claimUserLimited(k.user.id)) return res.status(429).json({ error: "Too many tries. Wait a minute." });
  const { cfg, user } = k;
  try {
    const plaque = await P.findPlaque(cfg, typeof body.code === "string" ? body.code : "", deps.fetchImpl);
    const view = plaque && await P.plaqueView(cfg, plaque, deps.fetchImpl);
    if (!view) return res.status(404).json({ error: "We couldn't find that plaque." });
    const name = K.cleanName(body.name);
    if (!name.ok) return res.status(400).json({ error: name.error || "That name won't work." });
    const species = view.species.length === 1 ? view.species[0] : body.species;
    if (!view.species.includes(species) || !K.validSpecies(species)) return res.status(400).json({ error: "Choose your species." });

    const existing = plaque.owner === user.id ? await K.animalForPlaque(cfg, user.id, plaque.code, deps.fetchImpl) : null;
    if (existing) return res.status(200).json({ animal: existing });
    // Room for one more animal, before taking the plaque.
    if (await K.countAnimals(cfg, user.id, deps.fetchImpl) >= K.MAX_ANIMALS) return res.status(400).json({ error: `You can keep up to ${K.MAX_ANIMALS} animals here.` });

    if (plaque.owner !== user.id) {
      if (!plaque.claimable) return res.status(409).json({ error: "This plaque can't be registered online. Email us at sales@allthingsreptile.com.au." });
      const who = [`u:${user.id}`];
      if (tooManyBad(who)) return res.status(429).json({ error: "Too many wrong claim codes. Wait a minute." });
      if (!(await verifyClaimCode(typeof body.claimCode === "string" ? body.claimCode : "", plaque.claimCodeHash))) {
        noteBad(who);
        return res.status(403).json({ error: "That claim code doesn't match this plaque. Check the card that came with it." });
      }
      const taken = plaque.owner ? false : await K.takeOwnership(cfg, plaque.code, user.id, deps.fetchImpl);
      if (!taken) {
        // Someone got there first, or it was this keeper's own double tap.
        const now = await P.findPlaque(cfg, plaque.code, deps.fetchImpl);
        if (!now || now.owner !== user.id) {
          return res.status(409).json({ error: "This plaque is already registered to another account. If it's yours, email us at sales@allthingsreptile.com.au." });
        }
      }
    }
    try {
      const animal = await K.insertAnimal(cfg, { user_id: user.id, species, name: name.value, plaque_code: plaque.code }, deps.fetchImpl);
      return res.status(200).json({ animal });
    } catch (e) {
      // A double tap: the other request added it.
      const again = await K.animalForPlaque(cfg, user.id, plaque.code, deps.fetchImpl);
      if (again) return res.status(200).json({ animal: again });
      throw e;
    }
  } catch (e) {
    return fail(res, e);
  }
};

// ?scope=account   GET → { account, animals }; POST { marketingConsent?, displayName? };
//                  DELETE { confirm: "DELETE" } removes the login and everything with it.
// ?scope=animals   POST { species, name? } add; PATCH { id, name?, species? }; DELETE { id }.
const account = async (req, res, deps) => {
  const body = req.method === "GET" ? {} : readBody(req, res);
  if (!body) return undefined;
  const k = await keeper(req, res, deps);
  if (!k) return undefined;
  if (req.method !== "GET" && writeLimited(`u:${k.user.id}`)) return res.status(429).json({ error: "Too many changes. Wait a minute." });
  const { cfg, user } = k;
  try {
    if (req.query.scope === "account") {
      if (req.method === "GET") return res.status(200).json(await K.getAccount(cfg, user, deps.fetchImpl));
      if (req.method === "POST") { await K.updateAccount(cfg, user, body, deps.fetchImpl); return res.status(200).json(await K.getAccount(cfg, user, deps.fetchImpl)); }
      if (req.method === "DELETE") {
        if (body.confirm !== "DELETE") return res.status(400).json({ error: "Confirm by typing DELETE." });
        await K.deleteAccount(cfg, user, deps.fetchImpl);
        return res.status(200).json({ ok: true });
      }
    } else {
      if (req.method === "POST") return res.status(200).json({ animal: await K.addAnimal(cfg, user, body, deps.fetchImpl) });
      if (req.method === "PATCH") return res.status(200).json({ animal: await K.editAnimal(cfg, user, body, deps.fetchImpl) });
      if (req.method === "DELETE") { await K.removeAnimal(cfg, user, body, deps.fetchImpl); return res.status(200).json({ ok: true }); }
    }
    res.setHeader("Allow", req.query.scope === "account" ? "GET, POST, DELETE" : "POST, PATCH, DELETE");
    return res.status(405).json({ error: "Not allowed." });
  } catch (e) {
    return fail(res, e);
  }
};

const handler = async (req, res, deps = {}) => {
  const d = { env: deps.env || process.env, fetchImpl: deps.fetchImpl, waitUntil: deps.waitUntil };
  req.query = req.query || {};
  // Scans first, whatever the method (middleware.js sends every atr.pet request here).
  if (req.query.scan !== undefined) return scan(req, res, d);
  const scope = req.query.scope;
  if (scope === "claim" && req.method === "POST") return claim(req, res, d);
  if (scope === "account" || scope === "animals") return account(req, res, d);
  if (req.method === "GET" && (req.query.group !== undefined || req.query.code !== undefined)) return lookup(req, res, d);
  res.setHeader("Allow", "GET, POST");
  res.setHeader("Cache-Control", "no-store");
  return res.status(req.method === "GET" ? 400 : 405).json({ error: "Not a plaque request." });
};

module.exports = handler;
