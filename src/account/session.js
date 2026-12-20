import { useSyncExternalStore } from "react";

// ─── ATR keeper sign-in (D7 step 1) ───────────────────────────────
// Rowan, 20 Dec 2026: no passwords. Keepers sign in with a code (or link)
// emailed to them, and can add a passkey (Face ID / Touch ID) for next time.
// Supabase Auth does the work; the app talks to it with the publishable key
// (REACT_APP_SUPABASE_URL, REACT_APP_SUPABASE_PUBLISHABLE_KEY; public by
// design). Everything else (account settings, My animals, plaque claims)
// goes through /api/plaque with the access token; the tables stay closed to
// the browser.
//
// The Supabase library is its own chunk, loaded only when someone signs in
// or already has a stored session, so the main bundle doesn't carry it.
//
// The emailed code is the main path: in an installed app (PWA) a link in an
// email opens the browser, not the app, so the keeper would end up signed in
// in the wrong place. The link still works when they're in a browser.

export const STORAGE_KEY = "atr-auth";
const URL_ = (process.env.REACT_APP_SUPABASE_URL || "").trim().replace(/\/+$/, "");
const KEY = (process.env.REACT_APP_SUPABASE_PUBLISHABLE_KEY || "").trim();
export const accountsConfigured = () => Boolean(URL_ && KEY);

// ── Store: { status: "unknown" | "out" | "in" | "off", user: { id, email } | null } ──
let state = { status: accountsConfigured() ? "unknown" : "off", user: null };
const listeners = new Set();
const set = (next) => { state = { ...state, ...next }; listeners.forEach(l => l()); };
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
export const useSession = () => useSyncExternalStore(subscribe, () => state, () => state);
export const getSessionState = () => state;

let clientPromise = null;
const userOf = (session) => (session && session.user ? { id: session.user.id, email: session.user.email || "" } : null);

export const getClient = () => {
  if (!accountsConfigured()) return Promise.reject(new Error("Accounts aren't set up yet."));
  if (!clientPromise) {
    clientPromise = import(/* webpackChunkName: "supabase-auth" */ "@supabase/supabase-js").then(({ createClient }) => {
      const client = createClient(URL_, KEY, {
        auth: { storageKey: STORAGE_KEY, persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, experimental: { passkey: true } },
      });
      client.auth.onAuthStateChange((_event, session) => {
        const user = userOf(session);
        set({ status: user ? "in" : "out", user });
      });
      return client;
    }).catch((e) => { clientPromise = null; throw e; }); // a failed chunk load can be retried
  }
  return clientPromise;
};

const hasStoredSession = () => {
  try { return Boolean(window.localStorage.getItem(STORAGE_KEY)); } catch (e) { return false; }
};
const arrivingFromEmailLink = () => {
  try { return /access_token=|error_description=/.test(window.location.hash || "") || /[?&]code=/.test(window.location.search || ""); } catch (e) { return false; }
};

// On app start: only wake the library if there's a session to restore (or a
// link to finish); otherwise the keeper is simply signed out.
export const initSession = () => {
  if (state.status !== "unknown") return;
  if (!hasStoredSession() && !arrivingFromEmailLink()) { set({ status: "out" }); return; }
  getClient()
    .then(c => c.auth.getSession())
    .then(({ data }) => { const user = userOf(data && data.session); set({ status: user ? "in" : "out", user }); })
    .catch(() => set({ status: "out" }));
};

// The current access token, or "" (refreshed by the library when needed).
export const getToken = async () => {
  if (state.status !== "in") return "";
  try {
    const c = await getClient();
    const { data } = await c.auth.getSession();
    return (data && data.session && data.session.access_token) || "";
  } catch (e) { return ""; }
};

const friendly = (error, fallback) => {
  const m = String((error && error.message) || "");
  if (/rate|too many|seconds/i.test(m)) return "Too many tries. Wait a minute and try again.";
  if (/expired|invalid/i.test(m)) return "That code didn't work. Check it, or send a new one.";
  return fallback;
};
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Emails a sign-in code (and link). New emails get an account.
export const sendCode = async (email) => {
  const e = String(email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(e) || e.length > 254) return { ok: false, error: "Enter a valid email address." };
  try {
    const c = await getClient();
    const { error } = await c.auth.signInWithOtp({ email: e, options: { shouldCreateUser: true, emailRedirectTo: `${window.location.origin}/profile/account` } });
    return error ? { ok: false, error: friendly(error, "We couldn't send the email. Try again.") } : { ok: true, email: e };
  } catch (err) { return { ok: false, error: "Check your connection and try again." }; }
};

export const verifyCode = async (email, code) => {
  const token = String(code || "").replace(/\s/g, "");
  if (!/^\d{6,10}$/.test(token)) return { ok: false, error: "Enter the code from the email." };
  try {
    const c = await getClient();
    const { data, error } = await c.auth.verifyOtp({ email, token, type: "email" });
    if (error || !data || !data.session) return { ok: false, error: friendly(error, "That code didn't work. Check it, or send a new one.") };
    set({ status: "in", user: userOf(data.session) });
    return { ok: true };
  } catch (err) { return { ok: false, error: "Check your connection and try again." }; }
};

export const passkeysSupported = () => {
  try { return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function"; } catch (e) { return false; }
};

export const signInWithPasskey = async () => {
  try {
    const c = await getClient();
    const { data, error } = await c.auth.signInWithPasskey();
    if (error || !data || !data.session) return { ok: false, error: "That didn't work. Sign in with an email code instead, then add a passkey." };
    set({ status: "in", user: userOf(data.session) });
    return { ok: true };
  } catch (err) { return { ok: false, error: "That didn't work. Sign in with an email code instead." }; }
};

export const addPasskey = async () => {
  try {
    const c = await getClient();
    const { error } = await c.auth.registerPasskey();
    return error ? { ok: false, error: "The passkey wasn't added. You can try again any time." } : { ok: true };
  } catch (err) { return { ok: false, error: "The passkey wasn't added. You can try again any time." }; }
};

export const signOut = async () => {
  try { const c = await getClient(); await c.auth.signOut(); } catch (e) { /* clear locally anyway */ }
  try { window.localStorage.removeItem(STORAGE_KEY); } catch (e) { /* nothing stored */ }
  set({ status: "out", user: null });
};

// Tests only.
export const __setSessionForTests = (next) => set(next);
