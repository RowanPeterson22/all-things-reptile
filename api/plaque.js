// ─── /api/plaque (QR plaques) ─────────────────────────────────────
// One function for the plaques (the project is near Vercel Hobby's function
// cap: this is the 10th of 12).
//
//   GET ?scan=RAW[&src=app]  A plaque scan. middleware.js rewrites every
//                            request on atr.pet / www.atr.pet here (before the
//                            pre-launch gate), RAW being the path. Looks the
//                            code up case-insensitively, logs the scan and 302s
//                            to the plaque's override destination, else its
//                            group page (/group/<slug>?plaque=CODE on the app).
//                            atr.pet/ goes to the store. An unknown or retired
//                            code gets a small friendly page (404) linking to
//                            allthingsreptile.com.au. Never cached, so every
//                            scan counts and a destination change is instant.
//   GET ?group=<slug>        { group: { slug, name, species } } for the group
//                            page.
//   GET ?code=XXXX           { plaque: { code, group } } for the registration
//                            page; 404 for an unknown or retired code.
//   POST {code, email, species, marketingConsent}
//                            Registers a plaque (email waitlist until logins
//                            exist, D7). 200 { ok: true }.
//
// The group, code and register calls follow the app's pre-launch rule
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

// Scans: generous (an expo crowd can share one address), just enough to slow
// someone walking the code space. Registration: tight.
const scanLimited = makeRateLimiter({ windowMs: 60 * 1000, max: 60 });
const lookupLimited = makeRateLimiter({ windowMs: 60 * 1000, max: 30 });
// Counted only once a request has passed the gate, so an expo crowd behind one
// address (venue Wi-Fi, carrier NAT) isn't locked out by others' failed tries.
const registerLimited = makeRateLimiter({ windowMs: 60 * 1000, max: 20 });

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
const lookup = async (req, res, deps) => {
  if (lookupLimited(clientIp(req))) return res.status(429).json({ error: "Too many tries. Wait a minute." });
  const cfg = await gated(req, res, deps);
  if (!cfg) return undefined;
  try {
    if (req.query.group !== undefined) {
      const group = await P.findGroup(cfg, String(req.query.group), deps.fetchImpl);
      return group ? res.status(200).json({ group }) : res.status(404).json({ error: "No such group." });
    }
    const plaque = await P.findPlaque(cfg, String(req.query.code), deps.fetchImpl);
    const group = plaque && await P.findGroup(cfg, plaque.group_slug, deps.fetchImpl);
    return plaque && group
      ? res.status(200).json({ plaque: { code: plaque.code, group } })
      : res.status(404).json({ error: "We couldn't find that plaque." });
  } catch (e) {
    return res.status(e instanceof P.PlaqueError ? e.status : 500).json({ error: e instanceof P.PlaqueError ? e.message : "Something went wrong." });
  }
};

// POST
const register = async (req, res, deps) => {
  res.setHeader("Cache-Control", "no-store");
  // JSON only: a cross-site form can't send it without a CORS preflight we never answer.
  if (!/^application\/json\b/i.test((req.headers && req.headers["content-type"]) || "")) return res.status(415).json({ error: "Send a JSON body." });
  const cfg = await gated(req, res, deps);
  if (!cfg) return undefined;
  if (registerLimited(clientIp(req))) return res.status(429).json({ error: "Too many tries. Wait a minute." });
  let body;
  try { body = req.body; } catch (e) { return res.status(400).json({ error: "Send a JSON body." }); }
  body = body && typeof body === "object" ? body : {};
  // Honeypot: a field people never see. Bots that fill it get a quiet "ok".
  if (typeof body.website === "string" && body.website.trim()) return res.status(200).json({ ok: true });
  const v = P.validateRegistration(body);
  if (!v.ok) return res.status(400).json({ error: v.error });
  try {
    const plaque = await P.findPlaque(cfg, v.value.code, deps.fetchImpl);
    if (!plaque) return res.status(404).json({ error: "We couldn't find that plaque." });
    const group = await P.findGroup(cfg, plaque.group_slug, deps.fetchImpl);
    if (!group || !group.species.includes(v.value.species)) return res.status(400).json({ error: "Choose one of the species for this plaque." });
    await P.saveRegistration(cfg, { ...v.value, code: plaque.code }, deps.fetchImpl);
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(e instanceof P.PlaqueError ? e.status : 500).json({ error: e instanceof P.PlaqueError ? e.message : "Something went wrong." });
  }
};

const handler = async (req, res, deps = {}) => {
  const d = { env: deps.env || process.env, fetchImpl: deps.fetchImpl, waitUntil: deps.waitUntil };
  req.query = req.query || {};
  // Scans first, whatever the method (middleware.js sends every atr.pet request here).
  if (req.query.scan !== undefined) return scan(req, res, d);
  if (req.method === "GET" && (req.query.group !== undefined || req.query.code !== undefined)) return lookup(req, res, d);
  if (req.method === "POST") return register(req, res, d);
  res.setHeader("Allow", "GET, POST");
  res.setHeader("Cache-Control", "no-store");
  return res.status(req.method === "GET" ? 400 : 405).json({ error: "Not a plaque request." });
};

module.exports = handler;
