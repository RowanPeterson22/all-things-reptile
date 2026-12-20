import { useEffect, useState } from "react";
import { T, SIZE } from "../constants/theme";
import SpeciesRow from "../components/SpeciesRow";
import { useSpeciesList } from "../data/speciesContent";
import { fetchGroup, cleanPlaqueCode } from "../plaques/plaqueApi";

// ─── Plaque group page (/group/:slug[?plaque=CODE]) ───────────────
// Where a QR plaque lands (atr.pet/CODE → /api/plaque → here). A plaque is
// generic per species group (e.g. Bearded Dragon), so this lists the group's
// species, each linking to its species page, and offers to register the
// plaque. The group (name, species) comes from plaque_groups via /api/plaque;
// names, latin and level from the species list. Behind the pre-launch gate
// like the rest of the app.
//
// canOpen: the visitor can open species pages (species or care section);
// otherwise the species are listed with no links, as on an ID result.

const card = { background: T.card, borderRadius: SIZE.radiusLg, padding: 16 };

const PlaqueGroupScreen = ({ slug, plaqueCode, canOpen, live = false, onSpecies, onRegister, fetchImpl }) => {
  const SPECIES = useSpeciesList(live);
  const [state, setState] = useState({ status: "loading" });
  useEffect(() => {
    let on = true;
    setState({ status: "loading" });
    fetchGroup(slug, fetchImpl).then(r => { if (on) setState(r.ok ? { status: "ok", group: r.group } : { status: "error", code: r.status }); });
    return () => { on = false; };
  }, [slug, fetchImpl]);
  const code = cleanPlaqueCode(plaqueCode);

  if (state.status === "loading") return <div style={{ padding: `8px ${SIZE.pad}px`, fontSize: 14, color: T.muted }}>Loading…</div>;
  if (state.status === "error") {
    return (
      <div style={{ padding: `8px ${SIZE.pad}px` }}>
        <div style={card}>
          <div style={{ fontSize: 17, fontWeight: 700, color: T.text, marginBottom: 6 }}>{state.code === 404 ? "We couldn't find this plaque's species" : "Couldn't load your plaque"}</div>
          <div style={{ fontSize: 14, color: T.muted, lineHeight: 1.6 }}>{state.code === 404 ? "Browse every species in Learn instead." : "Check your connection and try again."}</div>
        </div>
      </div>
    );
  }

  const bySlug = Object.fromEntries(SPECIES.map(s => [s.slug, s]));
  const members = state.group.species.map(s => bySlug[s]).filter(Boolean);
  return (
    <div data-testid="plaque-group" style={{ flex: 1, padding: `0 ${SIZE.pad}px` }}>
      <h2 style={{ margin: "0 0 6px", fontSize: 24, fontWeight: 700, color: T.text, lineHeight: 1.2 }}>{state.group.name}</h2>
      <div style={{ fontSize: 14, color: T.muted, lineHeight: 1.6, marginBottom: 8 }}>
        {members.length === 1 ? "Care for your reptile, from the people who made your plaque." : `Your plaque covers ${members.length} species. ${canOpen ? "Pick yours for its care guide." : "Pick yours when you register."}`}
      </div>
      {members.map(s => <SpeciesRow key={s.slug} species={s} onOpen={canOpen ? () => onSpecies(s.slug) : null} />)}
      {code && onRegister && (
        <div style={{ ...card, marginTop: 20 }}>
          <div style={{ fontSize: 17, fontWeight: 700, color: T.text, marginBottom: 6 }}>Register your plaque</div>
          <div style={{ fontSize: 14, color: T.muted, lineHeight: 1.6, marginBottom: 14 }}>
            Plaque <span style={{ color: T.text, fontWeight: 700, letterSpacing: "0.08em" }}>{code}</span>. Tell us which species you keep and we'll link it to your All Things Reptile account when accounts open.
          </div>
          <button type="button" onClick={() => onRegister(code)}
            style={{ background: T.accent, color: T.onAccent, border: "none", borderRadius: SIZE.radius, padding: "0 22px", minHeight: 48, fontSize: 15, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>
            Register plaque
          </button>
        </div>
      )}
      <div style={{ height: 20 }} />
    </div>
  );
};

export default PlaqueGroupScreen;
