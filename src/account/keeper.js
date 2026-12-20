import { useEffect, useSyncExternalStore } from "react";
import { readCode, BETA_HEADER } from "../beta/betaAccess";
import { getToken, useSession } from "./session";

// ─── The signed-in keeper's data: account settings and My animals ─
// One shared store, so My animals, Account, the plaque page and Home's
// "My animals" card all show the same thing and update together. Every call
// goes to /api/plaque with the keeper's access token (and, before launch,
// the tester code like every other API call).

const call = async (method, query, body, fetchImpl) => {
  const doFetch = fetchImpl || fetch;
  const token = await getToken();
  const code = readCode();
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (code) headers[BETA_HEADER] = code;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  try {
    const res = await doFetch(`/api/plaque?${query}`, { method, headers, credentials: "same-origin", body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, status: res.status, error: (data && data.error) || "Something went wrong. Try again." };
    return { ok: true, data };
  } catch (e) {
    return { ok: false, status: 0, error: "Check your connection and try again." };
  }
};

// ── Store: { status: "idle" | "loading" | "ok" | "error", account, animals, error } ──
let state = { status: "idle", account: null, animals: [], error: "" };
let forUser = null;
const listeners = new Set();
const set = (next) => { state = { ...state, ...next }; listeners.forEach(l => l()); };
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };

// Results land only if the same keeper is still signed in (a shared phone:
// someone signs out and another signs in while a request is in flight).
const forSame = (uid, fn) => { if (uid === forUser) fn(); };

export const loadKeeper = async (fetchImpl) => {
  const uid = forUser;
  set({ status: "loading", error: "" });
  const r = await call("GET", "scope=account", undefined, fetchImpl);
  forSame(uid, () => (r.ok ? set({ status: "ok", account: r.data.account, animals: r.data.animals || [] }) : set({ status: "error", error: r.error })));
  return r;
};

// The keeper's data, loaded once they're signed in and dropped when they sign out.
export const useKeeper = (fetchImpl) => {
  const session = useSession();
  const data = useSyncExternalStore(subscribe, () => state, () => state);
  useEffect(() => {
    const uid = session.status === "in" && session.user ? session.user.id : null;
    if (uid === forUser) return;
    forUser = uid;
    if (uid) loadKeeper(fetchImpl);
    else set({ status: "idle", account: null, animals: [], error: "" });
  }, [session.status, session.user, fetchImpl]);
  return { session, ...data, reload: () => loadKeeper(fetchImpl) };
};

const withAnimal = (animal) => {
  if (!animal) return;
  const rest = state.animals.filter(a => a.id !== animal.id);
  set({ animals: [...rest, animal].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))) });
};

export const addAnimal = async ({ species, name }, fetchImpl) => {
  const uid = forUser;
  const r = await call("POST", "scope=animals", { species, name: name || null }, fetchImpl);
  if (r.ok) forSame(uid, () => withAnimal(r.data.animal));
  return r;
};
export const editAnimal = async (id, changes, fetchImpl) => {
  const uid = forUser;
  const r = await call("PATCH", "scope=animals", { id, ...changes }, fetchImpl);
  if (r.ok) forSame(uid, () => withAnimal(r.data.animal));
  return r;
};
export const removeAnimal = async (id, fetchImpl) => {
  const uid = forUser;
  const r = await call("DELETE", "scope=animals", { id }, fetchImpl);
  if (r.ok) forSame(uid, () => set({ animals: state.animals.filter(a => a.id !== id) }));
  return r;
};
export const updateAccount = async (changes, fetchImpl) => {
  const uid = forUser;
  const r = await call("POST", "scope=account", changes, fetchImpl);
  if (r.ok) forSame(uid, () => set({ account: r.data.account, animals: r.data.animals || state.animals }));
  return r;
};
export const deleteAccount = async (fetchImpl) => call("DELETE", "scope=account", { confirm: "DELETE" }, fetchImpl);

// The plaque's page: what it is, and whether it's already this keeper's.
export const fetchPlaque = async (code, fetchImpl) => {
  const r = await call("GET", `code=${encodeURIComponent(code)}`, undefined, fetchImpl);
  return r.ok && r.data && r.data.plaque ? { ok: true, plaque: r.data.plaque } : { ok: false, status: r.status };
};
export const claimPlaque = async ({ code, claimCode, species, name }, fetchImpl) => {
  const uid = forUser;
  const r = await call("POST", "scope=claim", { code, claimCode, species, name: name || null }, fetchImpl);
  if (r.ok) forSame(uid, () => withAnimal(r.data.animal));
  return r;
};

// Tests only.
export const __resetKeeperForTests = () => { forUser = null; set({ status: "idle", account: null, animals: [], error: "" }); };
