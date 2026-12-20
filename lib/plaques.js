// ─── QR plaques, server side ──────────────────────────────────────
// Used by api/plaque.js. Talks to the atr project (plaque_groups, plaques,
// plaque_scans, plaque_registrations; migration 20261220090000_plaques.sql)
// with the secret key over plain fetch, like lib/supabase.js.
//
// Privacy (disclose in the privacy policy): a scan stores the time, the plaque,
// a city-level place from Vercel's geo headers, a coarse device type from the
// user agent, camera vs in-app (?src=app) and where we sent them. Never the IP
// address and never the user agent itself. Registrations store the plaque
// code, an email, the chosen species and opt-in marketing consent with its time.
// Logging: status codes only. Never log emails, codes with emails, or headers.

const { normaliseCode } = require("./plaqueCode");

const APP_ORIGIN = "https://app.allthingsreptile.com.au";
const STORE_ORIGIN = "https://allthingsreptile.com.au";
// Mirrors the destination check in the migration: our own sites only.
const DESTINATION_RE = /^https:\/\/(app\.)?allthingsreptile\.com\.au(\/[A-Za-z0-9/_.~?=&%-]*)?$/;
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// Printable ASCII only (no control characters, no Unicode spaces), so JS and
// the SQL check always agree.
const EMAIL_RE = /^[!-?A-~]+@[!-?A-~]+\.[!-?A-~]+$/;

class PlaqueError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ── Scan details (pure) ──

// Coarse device class from a user agent. The user agent itself is never stored.
const deviceFrom = (ua) => {
  const s = typeof ua === "string" ? ua : "";
  if (!s) return "other";
  if (/bot|crawl|spider|preview|facebookexternalhit|slackbot|whatsapp|telegram|discord|curl|wget|python|headless|httpclient|okhttp/i.test(s)) return "bot";
  if (/iPad|Tablet/i.test(s)) return "tablet";
  if (/iPhone|iPod/.test(s)) return "ios";
  if (/Android/.test(s)) return /Mobile/.test(s) ? "android" : "tablet";
  if (/Mobile/i.test(s)) return "mobile";
  if (/Windows|Macintosh|X11|Linux|CrOS/.test(s)) return "desktop";
  return "other";
};

const header = (headers, name) => {
  if (!headers) return "";
  const v = typeof headers.get === "function" ? headers.get(name) : headers[name];
  return typeof v === "string" ? v : Array.isArray(v) ? String(v[0] || "") : "";
};

// City-level place from Vercel's geo headers (the city is percent-encoded).
// Nothing finer: no IP, no latitude/longitude, no postcode.
const geoFrom = (headers) => {
  const clean = (v, max, re) => {
    let s = v;
    try { s = decodeURIComponent(v); } catch (e) { /* keep as sent */ }
    s = s.replace(/[\u0000-\u001f<>]/g, "").trim();
    if (re) return s.length <= max && re.test(s) ? s : null; // codes: exact or nothing
    return s.slice(0, max) || null;
  };
  return {
    city: clean(header(headers, "x-vercel-ip-city"), 80),
    region: clean(header(headers, "x-vercel-ip-country-region"), 10, /^[A-Za-z0-9-]+$/),
    country: clean(header(headers, "x-vercel-ip-country"), 2, /^[A-Za-z]{2}$/),
  };
};

const sourceFrom = (src) => (src === "app" ? "app" : "camera");

// Where a plaque sends people: its override, else its group page in the app.
// Outside production (preview deployments, vercel dev) the group page is a
// path on the same host, so a scan can be tried on the branch preview.
const destinationFor = (plaque, env = process.env) => {
  if (plaque.destination && DESTINATION_RE.test(plaque.destination)) return plaque.destination;
  const path = `/group/${encodeURIComponent(plaque.group_slug)}?plaque=${encodeURIComponent(plaque.code)}`;
  return env.VERCEL_ENV === "production" ? `${APP_ORIGIN}${path}` : path;
};

// ── The friendly page (unknown or retired code, or we couldn't look it up) ──
const NOTICE = {
  unknown: ["We couldn't find that plaque", "Check the code on your plaque and try again, or visit us at allthingsreptile.com.au."],
  unavailable: ["We couldn't open that plaque just now", "Try scanning it again in a minute, or visit us at allthingsreptile.com.au."],
};
const notFoundPage = (kind = "unknown") => {
  const [title, body] = NOTICE[kind] || NOTICE.unknown;
  return `<!doctype html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#000000">
<title>All Things Reptile</title>
<style>
  html, body { margin: 0; min-height: 100%; background: #000; color: #fff; }
  body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; -webkit-font-smoothing: antialiased; }
  main { box-sizing: border-box; max-width: 480px; margin: 0 auto; padding: 48px 24px; }
  .bar { width: 48px; height: 4px; background: #D25815; border-radius: 2px; margin-bottom: 20px; }
  .brand { font-size: 14px; font-weight: 700; color: #D25815; text-transform: uppercase; letter-spacing: 0.12em; margin: 0 0 12px; }
  h1 { font-size: 26px; line-height: 1.2; margin: 0 0 12px; }
  p { font-size: 16px; line-height: 1.6; color: #D6D6D6; margin: 0 0 24px; }
  a.btn { display: inline-block; background: #D25815; color: #fff; text-decoration: none; font-weight: 700; padding: 14px 22px; border-radius: 14px; }
  a.btn:focus-visible { outline: 3px solid #F07A36; outline-offset: 3px; }
</style>
</head>
<body>
<main>
  <div class="bar"></div>
  <p class="brand">All Things Reptile</p>
  <h1>${title}</h1>
  <p>${body}</p>
  <a class="btn" href="${STORE_ORIGIN}">Go to allthingsreptile.com.au</a>
</main>
</body>
</html>`;
};
const PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

// ── Registration input (pure) ──
// → { ok: true, value } or { ok: false, error }
const validateRegistration = (body) => {
  const b = body && typeof body === "object" ? body : {};
  const code = normaliseCode(typeof b.code === "string" ? b.code : "");
  if (!code) return { ok: false, error: "That plaque code isn't right." };
  const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
  if (email.length < 3 || email.length > 254 || !EMAIL_RE.test(email)) return { ok: false, error: "Enter a valid email address." };
  const species = typeof b.species === "string" ? b.species.trim() : "";
  if (!species || species.length > 100 || !SLUG_RE.test(species)) return { ok: false, error: "Choose your species." };
  if (b.marketingConsent !== undefined && typeof b.marketingConsent !== "boolean") return { ok: false, error: "Something went wrong. Try again." };
  return { ok: true, value: { code, email, species, marketingConsent: b.marketingConsent === true } };
};

// ── Supabase ──
const call = async (cfg, path, init, fetchImpl, what) => {
  const doFetch = fetchImpl || globalThis.fetch;
  let res;
  try {
    res = await doFetch(`${cfg.url}${path}`, { ...init, headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, ...(init.headers || {}) } });
  } catch (e) {
    console.error(`plaques: ${what} network error`);
    throw new PlaqueError(502, "Couldn't reach the plaque service. Try again.");
  }
  if (!res.ok) {
    console.error(`plaques: ${what} returned ${res.status}`);
    throw new PlaqueError(502, "The plaque service had a problem. Try again.");
  }
  return res;
};
const rows = async (res) => {
  const data = await res.json().catch(() => null);
  return Array.isArray(data) ? data : [];
};
const groupOut = (g) => ({ slug: g.slug, name: g.name, species: Array.isArray(g.species) ? g.species.filter(s => typeof s === "string" && SLUG_RE.test(s)) : [] });

// Active plaque by canonical code, or null. { code, group_slug, destination }
const findPlaque = async (cfg, code, fetchImpl) => {
  const c = normaliseCode(code);
  if (!c) return null;
  const q = `select=code,group_slug,destination,status&code=eq.${encodeURIComponent(c)}&limit=1`;
  const r = (await rows(await call(cfg, `/rest/v1/plaques?${q}`, { method: "GET", headers: { Accept: "application/json" } }, fetchImpl, "plaque lookup")))[0];
  return r && r.status === "active" ? { code: r.code, group_slug: r.group_slug, destination: r.destination || null } : null;
};

const findGroup = async (cfg, slug, fetchImpl) => {
  if (typeof slug !== "string" || slug.length > 60 || !SLUG_RE.test(slug)) return null;
  const q = `select=slug,name,species&slug=eq.${encodeURIComponent(slug)}&limit=1`;
  const r = (await rows(await call(cfg, `/rest/v1/plaque_groups?${q}`, { method: "GET", headers: { Accept: "application/json" } }, fetchImpl, "group lookup")))[0];
  return r ? groupOut(r) : null;
};

const recordScan = async (cfg, scan, fetchImpl) => {
  await call(cfg, "/rest/v1/plaque_scans", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({
      code: scan.code, city: scan.city, region: scan.region, country: scan.country,
      device: scan.device, source: scan.source, destination: String(scan.destination).slice(0, 300),
    }),
  }, fetchImpl, "scan insert");
};

// One registration per plaque and email; registering again updates the
// species and consent (the latest choice wins, with its own timestamp).
const saveRegistration = async (cfg, reg, fetchImpl) => {
  await call(cfg, "/rest/v1/plaque_registrations?on_conflict=code,email", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      code: reg.code, email: reg.email, species: reg.species,
      marketing_consent: reg.marketingConsent, consent_at: reg.marketingConsent ? new Date().toISOString() : null,
    }),
  }, fetchImpl, "registration upsert");
};

module.exports = {
  APP_ORIGIN, STORE_ORIGIN, DESTINATION_RE, PlaqueError,
  deviceFrom, geoFrom, sourceFrom, destinationFor, notFoundPage, PAGE_HEADERS, validateRegistration,
  findPlaque, findGroup, recordScan, saveRegistration,
};
