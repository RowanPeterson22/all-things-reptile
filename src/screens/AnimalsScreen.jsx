import { useState } from "react";
import { T, SIZE } from "../constants/theme";
import { useSpeciesList } from "../data/speciesContent";
import { useKeeper, addAnimal, editAnimal, removeAnimal } from "../account/keeper";
import { SignInPanel, Message, PrimaryButton, SecondaryButton, TextButton, ErrorLine, panel, labelStyle, inputStyle } from "../account/AccountUi";

// ─── My animals (/profile/collection) ─────────────────────────────
// The keeper's animals: each plaque they register becomes one (Rowan,
// 20 Dec 2026), and they can add others by hand. Rename, remove, open the
// care guide. Signed out: sign in first.

// Type to find one of the app's species.
// legend: the group's label (a fieldset, so screen readers announce it).
export const SpeciesChooser = ({ value, onChange, species: allowed, live = false, legend = "Species" }) => (
  <fieldset style={{ border: "none", margin: 0, padding: 0, minWidth: 0 }}>
    <legend style={{ ...labelStyle, padding: 0 }}>{legend}</legend>
    <SpeciesChoice value={value} onChange={onChange} allowed={allowed} live={live} />
  </fieldset>
);

const SpeciesChoice = ({ value, onChange, allowed, live }) => {
  const SPECIES = useSpeciesList(live);
  const [q, setQ] = useState("");
  const pool = allowed ? SPECIES.filter(s => allowed.includes(s.slug)) : SPECIES;
  const chosen = SPECIES.find(s => s.slug === value);
  if (chosen) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 48, padding: "4px 4px 4px 14px", borderRadius: SIZE.radius, background: T.segOn, border: `1px solid ${T.accent}`, marginBottom: 14 }}>
        <span aria-hidden="true" style={{ fontSize: 20 }}>{chosen.emoji}</span>
        <span style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: 600, color: T.text }}>{chosen.name}</span>
        {(!allowed || allowed.length > 1) && <TextButton onClick={() => onChange("")}>Change</TextButton>}
      </div>
    );
  }
  const ql = q.trim().toLowerCase();
  const hits = (ql ? pool.filter(s => s.name.toLowerCase().includes(ql) || (s.latin || "").toLowerCase().includes(ql)) : pool).slice(0, allowed ? 20 : 8);
  return (
    <div style={{ marginBottom: 14 }}>
      {!allowed && <input aria-label="Find a species" placeholder="Type a species name" value={q} onChange={(e) => setQ(e.target.value)} style={{ ...inputStyle, marginBottom: 8 }} />}
      {hits.map(s => (
        <button key={s.slug} type="button" onClick={() => onChange(s.slug)}
          style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", minHeight: 48, padding: "4px 14px", marginBottom: 6, borderRadius: SIZE.radius, background: T.field, border: `1px solid ${T.fieldBorder}`, color: T.text, fontSize: 15, fontFamily: "inherit", cursor: "pointer", textAlign: "left", boxSizing: "border-box" }}>
          <span aria-hidden="true" style={{ fontSize: 20 }}>{s.emoji}</span>
          <span style={{ minWidth: 0 }}>{s.name}</span>
        </button>
      ))}
      {ql && hits.length === 0 && <div style={{ fontSize: 14, color: T.muted, padding: "6px 2px" }}>No species match that. The app covers 46 Australian natives.</div>}
    </div>
  );
};

const AddAnimal = ({ onDone, live }) => {
  const [species, setSpecies] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    if (!species) { setError("Choose a species."); return; }
    setBusy(true); setError("");
    const r = await addAnimal({ species, name });
    setBusy(false);
    if (r.ok) onDone(); else setError(r.error);
  };
  return (
    <form data-testid="add-animal" onSubmit={(e) => { e.preventDefault(); save(); }} noValidate style={{ ...panel, marginBottom: 16 }}>
      <div style={{ fontSize: 17, fontWeight: 700, color: T.text, marginBottom: 12 }}>Add an animal</div>
      <SpeciesChooser value={species} onChange={setSpecies} live={live} />
      <label htmlFor="animal-name" style={labelStyle}>Name (optional)</label>
      <input id="animal-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="e.g. Spike" style={{ ...inputStyle, marginBottom: 14 }} />
      <ErrorLine>{error}</ErrorLine>
      <PrimaryButton type="submit" busy={busy}>{busy ? "Saving…" : "Add to My animals"}</PrimaryButton>
      <SecondaryButton onClick={onDone} style={{ marginTop: 10 }}>Cancel</SecondaryButton>
    </form>
  );
};

const AnimalRow = ({ animal, species, canOpen, onSpecies }) => {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(animal.name || "");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const title = animal.name || (species ? species.name : animal.species);
  const save = async () => {
    setBusy(true); setError("");
    const r = await editAnimal(animal.id, { name });
    setBusy(false);
    if (r.ok) setEditing(false); else setError(r.error);
  };
  const remove = async () => {
    setBusy(true); setError("");
    const r = await removeAnimal(animal.id);
    setBusy(false);
    if (!r.ok) setError(r.error);
  };
  return (
    <div data-testid="animal-row" style={{ ...panel, marginBottom: 10 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <div aria-hidden="true" style={{ width: 44, height: 44, borderRadius: 12, background: T.cardHi, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22, flexShrink: 0 }}>{species ? species.emoji : "🦎"}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: T.text, overflowWrap: "anywhere" }}>{title}</div>
          <div style={{ fontSize: 13, color: T.muted }}>
            {animal.name && species ? species.name : ""}{animal.name && species && animal.plaque ? " · " : ""}{animal.plaque ? `Plaque ${animal.plaque}` : ""}
          </div>
        </div>
      </div>
      {editing ? (
        <form onSubmit={(e) => { e.preventDefault(); save(); }} noValidate style={{ marginTop: 14 }}>
          <label htmlFor={`name-${animal.id}`} style={labelStyle}>Name</label>
          <input id={`name-${animal.id}`} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} style={{ ...inputStyle, marginBottom: 12 }} />
          <ErrorLine>{error}</ErrorLine>
          <PrimaryButton type="submit" busy={busy}>Save</PrimaryButton>
          <SecondaryButton onClick={() => { setEditing(false); setName(animal.name || ""); setError(""); }} style={{ marginTop: 8 }}>Cancel</SecondaryButton>
        </form>
      ) : confirm ? (
        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 14, color: T.body, lineHeight: 1.55, marginBottom: 12 }}>
            Remove {title} from My animals?{animal.plaque ? " The plaque stays registered to you; scan it to add it back." : ""}
          </div>
          <ErrorLine>{error}</ErrorLine>
          <PrimaryButton busy={busy} onClick={remove}>Remove</PrimaryButton>
          <SecondaryButton onClick={() => setConfirm(false)} style={{ marginTop: 8 }}>Keep</SecondaryButton>
        </div>
      ) : (
        <div style={{ display: "flex", gap: 4, marginTop: 6, flexWrap: "wrap" }}>
          {canOpen && species && <TextButton onClick={() => onSpecies(species.slug)}>Care guide</TextButton>}
          <TextButton onClick={() => setEditing(true)}>Rename</TextButton>
          <TextButton onClick={() => setConfirm(true)} style={{ color: T.muted }}>Remove</TextButton>
        </div>
      )}
    </div>
  );
};

// live: published species names (as Browse); else the bundled snapshot.
const AnimalsScreen = ({ canOpen, onSpecies, live = false }) => {
  const keeper = useKeeper();
  const SPECIES = useSpeciesList(live);
  const [adding, setAdding] = useState(false);
  const bySlug = Object.fromEntries(SPECIES.map(s => [s.slug, s]));
  const pad = { flex: 1, padding: `0 ${SIZE.pad}px 20px` };

  if (keeper.session.status === "off") return <div style={pad}><Message title="Coming soon">ATR accounts aren't switched on yet.</Message></div>;
  if (keeper.session.status === "unknown") return <div style={{ ...pad, fontSize: 14, color: T.muted }}>Loading…</div>;
  if (keeper.session.status === "out") {
    return <div style={pad}><SignInPanel title="Sign in to see your animals" intro="Keep all your animals in one place, each with its care guide. Enter your email and we'll send you a code. No password needed. New here? This creates your free account." /></div>;
  }
  if (keeper.status === "error") return <div style={pad}><Message title="Couldn't load your animals" onRetry={keeper.reload}>{keeper.error}</Message></div>;
  if (keeper.status !== "ok") return <div style={{ ...pad, fontSize: 14, color: T.muted }}>Loading…</div>;

  return (
    <div data-testid="my-animals" style={pad}>
      {keeper.animals.length === 0 && !adding && (
        <div style={{ ...panel, marginBottom: 16 }}>
          <div style={{ fontSize: 17, fontWeight: 700, color: T.text, marginBottom: 6 }}>No animals yet</div>
          <div style={{ fontSize: 14, color: T.muted, lineHeight: 1.6 }}>Scan an ATR plaque to register it here, or add an animal yourself.</div>
        </div>
      )}
      {adding ? <AddAnimal onDone={() => setAdding(false)} live={live} /> : (
        <PrimaryButton onClick={() => setAdding(true)} style={{ marginBottom: 16 }}>Add an animal</PrimaryButton>
      )}
      {keeper.animals.map(a => <AnimalRow key={a.id} animal={a} species={bySlug[a.species]} canOpen={canOpen} onSpecies={onSpecies} />)}
    </div>
  );
};

export default AnimalsScreen;
