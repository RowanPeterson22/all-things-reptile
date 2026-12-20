import { T } from "../constants/theme";
import Icon from "./Icon";

// ─── Species row ──────────────────────────────────────────────────
// Emoji tile, name, latin and level pill, with a chevron. Search results and
// the plaque group page. onOpen: null when the visitor can't open species
// pages (the row then reads as information only).
export const levelColour = (level) => {
  if (level === "Beginner") return { bg: T.okBg, color: T.ok };
  if (level === "Intermediate") return { bg: T.chipBg, color: T.chip };
  return { bg: T.noBg, color: T.no };
};

const SpeciesRow = ({ species: s, onOpen }) => {
  const lc = levelColour(s.level);
  const open = Boolean(onOpen);
  return (
    <div onClick={open ? onOpen : undefined} role={open ? "link" : undefined} tabIndex={open ? 0 : undefined}
      onKeyDown={open ? (e) => { if (e.key === "Enter") onOpen(); } : undefined}
      style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 0", minHeight: 56, borderBottom: `1px solid ${T.rule}`, cursor: open ? "pointer" : "default", opacity: open ? 1 : 0.8 }}>
      <div aria-hidden="true" style={{ width: 44, height: 44, borderRadius: 12, background: T.card, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22, flexShrink: 0 }}>{s.emoji}</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 15, fontWeight: 700, color: T.text, marginBottom: 2 }}>{s.name}</div>
        <div style={{ fontSize: 13, color: T.muted, fontStyle: "italic", marginBottom: 5 }}>{s.latin}</div>
        <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 9px", borderRadius: 999, background: lc.bg, color: lc.color }}>{s.level}</span>
      </div>
      {open && <span aria-hidden="true" style={{ color: T.muted }}><Icon name="chevron" size={16} /></span>}
    </div>
  );
};

export default SpeciesRow;
