// ─── Plaque claim codes ───────────────────────────────────────────
// Rowan, 20 Dec 2026: one owner per plaque, proven by a private claim code
// packed with the plaque (on a card or sticker, never on the plaque itself).
// The QR code is public (anyone near the enclosure can scan it); the claim
// code shows the keeper bought it.
//
// Format: 8 characters from the plaque alphabet (no 0 O 1 I L), shown as
// XXXX-XXXX. 31^8 ≈ 8.5 × 10^11 codes. Only a slow hash is stored
// (plaques.claim_code_hash): PBKDF2-SHA256, 100,000 iterations, random salt,
// "pbkdf2-sha256$<iterations>$<salt>$<hash>" (base64url). Each hash has its
// own salt, so a leaked table would cost roughly 100 GPU-days per plaque to
// crack: far more than a plaque is worth. No server secret is needed, so
// scripts/plaque-batch.mjs can make the hashes offline.
//
// Web Crypto only, so it runs in Vercel functions and in Node scripts alike.
// Never log claim codes.

const { ALPHABET, randomCode } = require("./plaqueCode");

const LEN = 8;
const ITERATIONS = 100000;
const CLAIM_RE = /^[2-9ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/;
const HASH_RE = /^pbkdf2-sha256\$(\d{5,7})\$([A-Za-z0-9_-]{16,64})\$([A-Za-z0-9_-]{32,128})$/;

const subtle = () => {
  const c = globalThis.crypto;
  if (!c || !c.subtle) throw new Error("Web Crypto is not available");
  return c.subtle;
};
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const fromB64url = (s) => new Uint8Array(Buffer.from(s, "base64url"));

// Typed or printed → canonical, or "". Case, spaces and dashes don't matter.
const normaliseClaimCode = (raw) => {
  if (typeof raw !== "string" || raw.length > 40) return "";
  const s = raw.toUpperCase().replace(/[\s-]/g, "");
  return CLAIM_RE.test(s) ? s : "";
};

const formatClaimCode = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;

// randomInt(max) → integer in [0, max): crypto.randomInt in Node.
const newClaimCode = (randomInt) => randomCode(randomInt) + randomCode(randomInt);

const derive = async (code, salt, iterations) => {
  const key = await subtle().importKey("raw", new TextEncoder().encode(code), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await subtle().deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256));
};

const hashClaimCode = async (code, { iterations = ITERATIONS, salt } = {}) => {
  const c = normaliseClaimCode(code);
  if (!c) throw new Error("Not a claim code");
  const s = salt || globalThis.crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2-sha256$${iterations}$${b64url(s)}$${b64url(await derive(c, s, iterations))}`;
};

// Constant-time compare of the derived bits.
const verifyClaimCode = async (code, stored) => {
  const c = normaliseClaimCode(code);
  const m = typeof stored === "string" ? HASH_RE.exec(stored) : null;
  if (!c || !m) return false;
  const iterations = Number(m[1]);
  if (iterations < 10000 || iterations > 2000000) return false;
  const want = fromB64url(m[3]);
  const got = await derive(c, fromB64url(m[2]), iterations);
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ want[i];
  return diff === 0;
};

module.exports = { LEN, ITERATIONS, CLAIM_RE, ALPHABET, normaliseClaimCode, formatClaimCode, newClaimCode, hashClaimCode, verifyClaimCode };
