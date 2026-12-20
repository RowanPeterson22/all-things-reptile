import { readCode, BETA_HEADER } from "../beta/betaAccess";

// ─── QR plaques: the app's calls to /api/plaque ───────────────────
// Before launch these need the atr_gate cookie (sent by the browser) or the
// tester code (x-atr-beta), like species content. Plaque groups are data
// (plaque_groups in Supabase), never hard-coded here. The plaque page and
// registering a plaque live in src/account/keeper.js (they need the keeper).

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

// Plaque codes as printed: 4 characters, no 0 O 1 I L (lib/plaqueCode.js).
export const PLAQUE_CODE_RE = /^[2-9ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;
export const cleanPlaqueCode = (raw) => {
  const s = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  return PLAQUE_CODE_RE.test(s) ? s : "";
};
