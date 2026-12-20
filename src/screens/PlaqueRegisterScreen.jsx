import { useEffect, useState } from "react";
import { T, SIZE } from "../constants/theme";
import { useSpeciesList } from "../data/speciesContent";
import { fetchPlaque, registerPlaque, cleanPlaqueCode } from "../plaques/plaqueApi";

// ─── Register your plaque (/plaque/:code) ─────────────────────────
// Until ATR logins exist (D7) this is an email waitlist: the plaque code
// (pre-filled from the URL), the keeper's email, the species they keep (one of
// the plaque group's) and an opt-in for news, unticked by default. The server
// validates everything again and records when consent was given.

const PRIVACY_URL = "https://allthingsreptile.com.au/policies/privacy-policy";
const card = { background: T.card, borderRadius: SIZE.radiusLg, padding: 16 };
const label = { display: "block", fontSize: 13, fontWeight: 700, color: T.muted, textTransform: "uppercase", letterSpacing: "0.08em", margin: "0 0 8px" };
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
// Off-screen for people, still in the form for bots (the server's honeypot).
const HIDDEN = { position: "absolute", left: -10000, top: "auto", width: 1, height: 1, overflow: "hidden" };

const Message = ({ title, children }) => (
  <div style={{ padding: `8px ${SIZE.pad}px` }}>
    <div style={card}>
      <div style={{ fontSize: 17, fontWeight: 700, color: T.text, marginBottom: 6 }}>{title}</div>
      <div style={{ fontSize: 14, color: T.muted, lineHeight: 1.6 }}>{children}</div>
    </div>
  </div>
);

const PlaqueRegisterScreen = ({ code: rawCode, live = false, fetchImpl }) => {
  const SPECIES = useSpeciesList(live);
  const code = cleanPlaqueCode(rawCode);
  const [state, setState] = useState({ status: code ? "loading" : "missing" });
  const [species, setSpecies] = useState("");
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!code) return undefined;
    let on = true;
    fetchPlaque(code, fetchImpl).then(r => {
      if (!on) return;
      setState(r.ok ? { status: "ok", plaque: r.plaque } : { status: r.status === 404 ? "missing" : "error" });
      if (r.ok && r.plaque.group.species.length === 1) setSpecies(r.plaque.group.species[0]);
    });
    return () => { on = false; };
  }, [code, fetchImpl]);

  if (state.status === "loading") return <div style={{ padding: `8px ${SIZE.pad}px`, fontSize: 14, color: T.muted }}>Loading…</div>;
  if (state.status === "missing") return <Message title="We couldn't find that plaque">Check the 4-character code on your plaque and scan it again.</Message>;
  if (state.status === "error") return <Message title="Couldn't load your plaque">Check your connection and try again.</Message>;
  if (done) return <Message title="You're registered">Thanks. We'll link plaque {state.plaque.code} to your All Things Reptile account when accounts open.</Message>;

  const bySlug = Object.fromEntries(SPECIES.map(s => [s.slug, s]));
  const options = state.plaque.group.species.map(s => bySlug[s]).filter(Boolean);
  const submit = async (e) => {
    e.preventDefault();
    if (sending) return;
    const em = email.trim();
    if (!species) { setError("Choose your species."); return; }
    if (!EMAIL_RE.test(em)) { setError("Enter a valid email address."); return; }
    setError("");
    setSending(true);
    const r = await registerPlaque({ code: state.plaque.code, email: em, species, marketingConsent: consent, website }, fetchImpl);
    setSending(false);
    if (r.ok) setDone(true); else setError(r.error);
  };
  const input = { width: "100%", boxSizing: "border-box", minHeight: 48, padding: "0 14px", fontSize: 16, fontFamily: "inherit", color: T.text, background: T.field, border: `1px solid ${T.fieldBorder}`, borderRadius: SIZE.radius };

  return (
    <form data-testid="plaque-register" onSubmit={submit} noValidate style={{ flex: 1, padding: `0 ${SIZE.pad}px`, position: "relative" }}>
      <div style={{ fontSize: 14, color: T.muted, lineHeight: 1.6, marginBottom: 16 }}>
        {state.plaque.group.name} plaque <span style={{ color: T.text, fontWeight: 700, letterSpacing: "0.08em" }}>{state.plaque.code}</span>
      </div>

      <fieldset style={{ border: "none", margin: "0 0 18px", padding: 0, minWidth: 0 }}>
        <legend style={{ ...label, padding: 0 }}>Your species</legend>
        {options.map(s => {
          const on = species === s.slug;
          return (
            <label key={s.slug} style={{ display: "flex", alignItems: "center", gap: 12, minHeight: 48, padding: "4px 14px", marginBottom: 8, borderRadius: SIZE.radius, background: on ? T.segOn : T.card, border: `1px solid ${on ? T.accent : "transparent"}`, cursor: "pointer", boxSizing: "border-box" }}>
              <input type="radio" name="species" value={s.slug} checked={on} onChange={() => setSpecies(s.slug)} style={{ accentColor: T.accent, width: 18, height: 18, margin: 0, flexShrink: 0 }} />
              <span style={{ fontSize: 15, fontWeight: 600, color: T.text, minWidth: 0 }}>{s.name}</span>
            </label>
          );
        })}
      </fieldset>

      <label htmlFor="plaque-email" style={label}>Email</label>
      <input id="plaque-email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} style={{ ...input, marginBottom: 18 }} />

      <div aria-hidden="true" inert style={HIDDEN}>
        <label>Website <input type="text" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label>
      </div>

      <label style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 18, cursor: "pointer" }}>
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} style={{ accentColor: T.accent, width: 20, height: 20, margin: "2px 0 0", flexShrink: 0 }} />
        <span style={{ fontSize: 14, color: T.body, lineHeight: 1.55 }}>Send me news and offers from All Things Reptile. Optional; unsubscribe any time.</span>
      </label>

      <div style={{ fontSize: 13, color: T.muted, lineHeight: 1.6, marginBottom: 18 }}>
        We use your email to link this plaque to your account when accounts open. See our <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer" style={{ color: T.accentText }}>privacy policy</a>.
      </div>

      {error && <div role="alert" style={{ fontSize: 14, color: T.no, background: T.noBg, borderRadius: SIZE.radius, padding: "10px 14px", marginBottom: 14 }}>{error}</div>}

      <button type="submit" disabled={sending}
        style={{ width: "100%", background: T.accent, color: T.onAccent, border: "none", borderRadius: SIZE.radius, minHeight: 48, fontSize: 15, fontWeight: 700, cursor: sending ? "default" : "pointer", opacity: sending ? 0.7 : 1, fontFamily: "inherit" }}>
        {sending ? "Registering…" : "Register plaque"}
      </button>
      <div style={{ height: 20 }} />
    </form>
  );
};

export default PlaqueRegisterScreen;
