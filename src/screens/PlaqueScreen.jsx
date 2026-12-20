import { useEffect, useState } from "react";
import { T, SIZE } from "../constants/theme";
import SpeciesRow from "../components/SpeciesRow";
import { useSpeciesList } from "../data/speciesContent";
import { useSession } from "../account/session";
import { useKeeper, fetchPlaque, claimPlaque } from "../account/keeper";
import { cleanPlaqueCode } from "../plaques/plaqueApi";
import { SpeciesChooser } from "./AnimalsScreen";
import { SignInPanel, Message, PrimaryButton, SecondaryButton, ErrorLine, panel, labelStyle, inputStyle } from "../account/AccountUi";

// ─── A plaque's page (/plaque/:code) ──────────────────────────────
// Where a scan lands (atr.pet/CODE → /api/plaque → here). Shows what the
// plaque is for (one species, or a group's) with the care guide, and
// "Register this plaque" (Rowan, 20 Dec 2026):
//   • it needs an ATR account; a keeper already signed in on this device
//     goes straight to the claim code, and one who already owns the plaque
//     just sees it's theirs, with nothing to fill in;
//   • the claim code from the card packed with the plaque proves they
//     bought it (one owner per plaque);
//   • registering adds the animal to My animals.
// canRegister: accounts are open to this visitor (the Account section).

const PlaqueScreen = ({ code: rawCode, canOpen, canRegister, live = false, onSpecies, onAnimals, fetchImpl }) => {
  const SPECIES = useSpeciesList(live);
  const session = useSession();
  useKeeper(fetchImpl);
  const code = cleanPlaqueCode(rawCode);
  const [state, setState] = useState({ status: code ? "loading" : "missing" });
  const [species, setSpecies] = useState("");
  const [claimCode, setClaimCode] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Look the plaque up again when the keeper signs in: it may be theirs.
  const who = session.status === "in" && session.user ? session.user.id : session.status;
  useEffect(() => {
    if (!code || who === "unknown") return undefined;
    let on = true;
    fetchPlaque(code, fetchImpl).then(r => {
      if (!on) return;
      setState(r.ok ? { status: "ok", plaque: r.plaque } : { status: r.status === 404 ? "missing" : "error" });
      if (r.ok && r.plaque.species.length === 1) setSpecies(r.plaque.species[0]);
    });
    return () => { on = false; };
  }, [code, who, fetchImpl]);

  const pad = { flex: 1, padding: `0 ${SIZE.pad}px 20px` };
  if (state.status === "missing") return <div style={pad}><Message title="We couldn't find that plaque">Check the 4-character code on your plaque and scan it again.</Message></div>;
  if (state.status === "error") return <div style={pad}><Message title="Couldn't load your plaque">Check your connection and try again.</Message></div>;
  if (state.status !== "ok") return <div style={{ ...pad, fontSize: 14, color: T.muted }}>Loading…</div>;

  const p = state.plaque;
  const bySlug = Object.fromEntries(SPECIES.map(s => [s.slug, s]));
  const members = p.species.map(s => bySlug[s]).filter(Boolean);
  const single = members.length === 1 ? members[0] : null;
  const heading = single ? single.name : (p.name || "Your plaque");

  const submit = async () => {
    if (!species) { setError("Choose your species."); return; }
    if (!p.yours && !claimCode.trim()) { setError("Enter the claim code from the card that came with your plaque."); return; }
    setBusy(true); setError("");
    const r = await claimPlaque({ code: p.code, claimCode, species, name }, fetchImpl);
    setBusy(false);
    if (r.ok) setState(s => ({ ...s, plaque: { ...s.plaque, yours: true, animal: r.data.animal } }));
    else setError(r.error);
  };

  const register = () => {
    if (!canRegister || session.status === "off") return <Message title="Plaque registration opens soon">Soon you'll be able to register this plaque to your ATR account and keep your animals in one place.</Message>;
    if (p.yours && p.animal) {
      return (
        <div data-testid="plaque-yours" style={panel}>
          <div style={{ fontSize: 17, fontWeight: 700, color: T.text, marginBottom: 6 }}>This plaque is yours</div>
          <div style={{ fontSize: 14, color: T.muted, lineHeight: 1.6, marginBottom: 14 }}>
            {p.animal.name ? <><span style={{ color: T.text, fontWeight: 700 }}>{p.animal.name}</span> is </> : "It's "}in My animals.
          </div>
          {onAnimals && <SecondaryButton onClick={onAnimals}>Open My animals</SecondaryButton>}
        </div>
      );
    }
    if (!p.yours && !p.claimable) return <Message title="Register this plaque">This plaque can't be registered online. Email us at sales@allthingsreptile.com.au and we'll set it up for you.</Message>;
    if (session.status === "unknown") return null;
    if (session.status !== "in") {
      return <SignInPanel title="Register this plaque" intro="Sign in to your ATR account to register this plaque and add it to My animals. Enter your email and we'll send you a code. No password needed. New here? This creates your free account." />;
    }
    return (
      <form data-testid="plaque-claim" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate style={panel}>
        <div style={{ fontSize: 17, fontWeight: 700, color: T.text, marginBottom: 6 }}>Register this plaque</div>
        <div style={{ fontSize: 14, color: T.muted, lineHeight: 1.6, marginBottom: 14 }}>
          {p.yours ? "This plaque is registered to you. Add it back to My animals." : <>Plaque <span style={{ color: T.text, fontWeight: 700, letterSpacing: "0.08em" }}>{p.code}</span>. It will be added to My animals.</>}
        </div>
        {!p.yours && <>
          <label htmlFor="claim-code" style={labelStyle}>Claim code</label>
          <input id="claim-code" value={claimCode} onChange={(e) => setClaimCode(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={12} placeholder="XXXX-XXXX"
            style={{ ...inputStyle, marginBottom: 6, letterSpacing: "0.12em", textTransform: "uppercase" }} />
          <div style={{ fontSize: 13, color: T.muted, lineHeight: 1.5, marginBottom: 14 }}>On the card that came with your plaque.</div>
        </>}
        {members.length > 1 && <>
          <div style={labelStyle}>Your species</div>
          <SpeciesChooser value={species} onChange={setSpecies} species={p.species} live={live} />
        </>}
        <label htmlFor="claim-name" style={labelStyle}>Your animal's name (optional)</label>
        <input id="claim-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="e.g. Spike" style={{ ...inputStyle, marginBottom: 14 }} />
        <ErrorLine>{error}</ErrorLine>
        <PrimaryButton type="submit" busy={busy}>{busy ? "Registering…" : "Register plaque"}</PrimaryButton>
      </form>
    );
  };

  return (
    <div data-testid="plaque-page" style={pad}>
      <h2 style={{ margin: "0 0 6px", fontSize: 24, fontWeight: 700, color: T.text, lineHeight: 1.2, overflowWrap: "break-word" }}>{heading}</h2>
      {single ? (
        <>
          <div style={{ fontSize: 14, color: T.muted, fontStyle: "italic", marginBottom: 14 }}>{single.latin}</div>
          {canOpen && <PrimaryButton onClick={() => onSpecies(single.slug)} style={{ marginBottom: 20 }}>Open the care guide</PrimaryButton>}
        </>
      ) : (
        <>
          <div style={{ fontSize: 14, color: T.muted, lineHeight: 1.6, marginBottom: 8 }}>This plaque covers {members.length} species.{canOpen ? " Pick yours for its care guide." : ""}</div>
          {members.map(s => <SpeciesRow key={s.slug} species={s} onOpen={canOpen ? () => onSpecies(s.slug) : null} />)}
          <div style={{ height: 20 }} />
        </>
      )}
      {register()}
    </div>
  );
};

export default PlaqueScreen;
