// ─── QR plaque codes and the atr.pet host ─────────────────────────
// Pure helpers shared by middleware.js (host routing), api/plaque.js (scans,
// registration) and scripts/plaque-batch.mjs (minting codes). No Supabase, no
// Node-only APIs: this runs in Routing Middleware too.
//
// Settled (Rowan, 19 Dec 2026): every plaque's QR encodes exactly
// HTTPS://ATR.PET/XXXX — uppercase, a 4-character code, no path prefix. That's
// 20 characters, all in the QR alphanumeric set, which is the most a version 1
// (21 × 21) symbol holds at error correction M. Never lengthen it.
//
// Alphabet: 2-9 and A-Z without I, L and O (0 and 1 are out too), so nothing
// printed on a plaque can be misread. 31 symbols, 31^4 = 923,521 codes.

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_LEN = 4;
const CODE_RE = /^[2-9ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;
const PLAQUE_HOSTS = new Set(["atr.pet", "www.atr.pet"]);
const URL_PREFIX = "HTTPS://ATR.PET/";

// Is this request for the plaque domain? Takes a hostname or a Host header
// (port and a trailing dot are ignored, case-insensitive).
const isPlaqueHost = (host) => {
  if (typeof host !== "string") return false;
  const h = host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  return PLAQUE_HOSTS.has(h);
};

// A path segment or typed code → the canonical code, or "" if it can't be one.
// Case-insensitive; surrounding slashes and spaces are dropped. Nothing else
// is "corrected": a code with 0, 1, I, L or O was never printed.
const normaliseCode = (raw) => {
  if (typeof raw !== "string" || raw.length > 32) return "";
  let s = raw.trim().replace(/^\/+|\/+$/g, "");
  try { s = decodeURIComponent(s); } catch (e) { return ""; }
  s = s.trim().toUpperCase();
  return CODE_RE.test(s) ? s : "";
};

// The exact text a plaque's QR encodes.
const plaqueUrl = (code) => {
  const c = normaliseCode(code);
  if (!c) throw new Error(`Not a plaque code: ${code}`);
  return `${URL_PREFIX}${c}`;
};

// A random code from randomInt(max) → integer in [0, max).
const randomCode = (randomInt) => {
  let s = "";
  for (let i = 0; i < CODE_LEN; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
};

module.exports = { ALPHABET, CODE_LEN, CODE_RE, PLAQUE_HOSTS, URL_PREFIX, isPlaqueHost, normaliseCode, plaqueUrl, randomCode };
