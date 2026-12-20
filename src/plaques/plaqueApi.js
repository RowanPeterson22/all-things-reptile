import { readCode, BETA_HEADER } from "../beta/betaAccess";

// ─── QR plaques: the app's calls to /api/plaque ───────────────────
// Before launch these need the atr_gate cookie (sent by the browser) or the
// tester code (x-atr-beta), like species content. Plaque groups are data
// (plaque_groups in Supabase), never hard-coded here.

const headers = (extra = {}) => {
  const code = readCode();
  return { Accept: "application/json", ...(code ? { [BETA_HEADER]: code } : {}), ...extra };
};

// → { ok: true, data } | { ok: false, status }
const getJson = async (url, fetchImpl) => {
  const doFetch = fetchImpl || fetch;
  try {
    const res = await doFetch(url, { headers: headers(), credentials: "same-origin" });
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, data: await res.json() };
  } catch (e) {
    return { ok: false, status: 0 };
  }
};

export const fetchGroup = async (slug, fetchImpl) => {
  const r = await getJson(`/api/plaque?group=${encodeURIComponent(slug)}`, fetchImpl);
  return r.ok && r.data && r.data.group ? { ok: true, group: r.data.group } : { ok: false, status: r.status };
};

export const fetchPlaque = async (code, fetchImpl) => {
  const r = await getJson(`/api/plaque?code=${encodeURIComponent(code)}`, fetchImpl);
  return r.ok && r.data && r.data.plaque ? { ok: true, plaque: r.data.plaque } : { ok: false, status: r.status };
};

// → { ok: true } | { ok: false, error }
export const registerPlaque = async ({ code, email, species, marketingConsent, website }, fetchImpl) => {
  const doFetch = fetchImpl || fetch;
  try {
    const res = await doFetch("/api/plaque", {
      method: "POST",
      credentials: "same-origin",
      headers: headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ code, email, species, marketingConsent: marketingConsent === true, website: website || "" }),
    });
    if (res.ok) return { ok: true };
    const data = await res.json().catch(() => null);
    return { ok: false, error: (data && data.error) || "Something went wrong. Try again." };
  } catch (e) {
    return { ok: false, error: "Check your connection and try again." };
  }
};

// Plaque codes as printed: 4 characters, no 0 O 1 I L (lib/plaqueCode.js).
export const PLAQUE_CODE_RE = /^[2-9ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;
export const cleanPlaqueCode = (raw) => {
  const s = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  return PLAQUE_CODE_RE.test(s) ? s : "";
};
