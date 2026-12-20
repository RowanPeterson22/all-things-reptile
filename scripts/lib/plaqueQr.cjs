// ─── QR plaques: codes, QR symbols and print files ───────────────
// The core of scripts/plaque-batch.mjs, kept CommonJS so the tests can load it.
// QR only: no plaque artwork or layout here (Rowan is still designing the
// plaques; size, shape and artwork are not settled).
//
// Settled spec (Rowan, 19 Dec 2026): the QR encodes exactly
// HTTPS://ATR.PET/XXXX (20 characters, alphanumeric mode), version 1 (21 × 21
// modules), error correction M, 4-module quiet zone, black on white. Default
// export size 22 mm. symbolQr() refuses anything that wouldn't be version 1.

const QRCode = require("qrcode");
const { plaqueUrl, randomCode, normaliseCode } = require("../../lib/plaqueCode");

const QUIET = 4;
const MODULES = 21;
const DEFAULT_SIZE_MM = 22;

// The QR matrix for a code. Throws if it isn't version 1 / M / alphanumeric.
const symbolQr = (code) => {
  const text = plaqueUrl(code);
  const qr = QRCode.create([{ data: text, mode: "alphanumeric" }], { errorCorrectionLevel: "M", version: 1 });
  if (qr.version !== 1 || qr.modules.size !== MODULES) throw new Error(`QR for ${text} isn't version 1 (got version ${qr.version})`);
  if (qr.errorCorrectionLevel.bit !== 0) throw new Error("QR isn't error correction M"); // M's format bits are 00
  if (qr.segments.length !== 1 || qr.segments[0].mode.id !== "Alphanumeric") throw new Error("QR isn't a single alphanumeric segment");
  return { text, size: qr.modules.size, dark: (r, c) => qr.modules.get(r, c) === 1 || qr.modules.get(r, c) === true };
};

// SVG path of the dark modules, offset by the quiet zone, in module units.
const modulePath = (qr) => {
  let d = "";
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (!qr.dark(r, c)) continue;
      // Merge horizontal runs into one rectangle.
      let w = 1;
      while (c + w < qr.size && qr.dark(r, c + w)) w++;
      d += `M${c + QUIET} ${r + QUIET}h${w}v1h-${w}z`;
      c += w - 1;
    }
  }
  return d;
};

// sizeMm: the symbol itself (21 modules), not counting the quiet zone. The
// file is (21 + 8) modules wide, so 22 mm → 30.38 mm including the white margin.
const moduleMm = (sizeMm) => sizeMm / MODULES;
const totalMm = (sizeMm) => moduleMm(sizeMm) * (MODULES + 2 * QUIET);
const fmt = (n) => Number(n.toFixed(4)).toString();

const qrSvg = (code, { sizeMm = DEFAULT_SIZE_MM } = {}) => {
  if (!(sizeMm > 0 && sizeMm <= 500)) throw new Error("size must be between 0 and 500 mm");
  const qr = symbolQr(code);
  const n = MODULES + 2 * QUIET;
  const t = fmt(totalMm(sizeMm));
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${t}mm" height="${t}mm" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges">
<title>${qr.text}</title>
<rect width="${n}" height="${n}" fill="#FFFFFF"/>
<path d="${modulePath(qr)}" fill="#000000"/>
</svg>
`;
};

// count unique codes not in `taken` (a Set of canonical codes).
const mintCodes = (count, { taken = new Set(), randomInt }) => {
  if (!Number.isInteger(count) || count < 1 || count > 5000) throw new Error("count must be 1 to 5000");
  const out = new Set();
  let tries = 0;
  while (out.size < count) {
    if (++tries > count * 50) throw new Error("Couldn't find enough unused codes");
    const c = randomCode(randomInt);
    if (!taken.has(c) && !out.has(c)) out.add(c);
  }
  return [...out];
};

const sqlString = (s) => `'${String(s).replace(/'/g, "''")}'`;

// One transaction, plain INSERT: a code that already exists fails the whole
// batch (re-run the script for new codes) instead of being skipped silently.
// A plaque is for one species (species) or a generic group (group); the
// label is whichever was given. hashes: { [code]: claim code hash } (claim
// codes themselves never go in the SQL).
const sqlOrNull = (v) => (v ? sqlString(v) : "null");
const insertSql = (codes, { species = null, group = null, batch, hashes = {} }) => `-- ${codes.length} plaques, ${species ? `species ${species}` : `group ${group}`}, batch ${batch}. Made by scripts/plaque-batch.mjs.
-- Run in the atr project's SQL editor. Fails (and inserts nothing) if any code exists already.
begin;
insert into public.plaques (code, species, group_slug, batch, claim_code_hash) values
${codes.map(c => `  (${sqlString(c)}, ${sqlOrNull(species)}, ${sqlOrNull(group)}, ${sqlString(batch)}, ${sqlOrNull(hashes[c])})`).join(",\n")};
commit;
`;

const csv = (codes, { species = "", group = "", batch }) => `code,url,species,group_slug,batch\n${codes.map(c => `${c},${plaqueUrl(c)},${species || ""},${group || ""},${batch}`).join("\n")}\n`;

// PRIVATE: each plaque's claim code, for printing the claim cards packed with
// the plaques. Anyone with this file can claim the plaques: keep it off shared
// drives and delete it once the cards are printed.
const claimCsv = (codes, claimCodes, { batch }) => `code,claim_code,url,batch\n${codes.map(c => `${c},${claimCodes[c]},${plaqueUrl(c)},${batch}`).join("\n")}\n`;

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// A4 contact sheets (portrait, 10 mm margins): every code's QR at its real
// size with the code under it, for proofing and test scans. → [svg, ...]
const contactSheets = (codes, { sizeMm = DEFAULT_SIZE_MM, group, batch, date }) => { // group: the label (species or group)
  const W = 210, H = 297, M = 10, HEAD = 12, LABEL = 6, GAP = 4;
  const q = totalMm(sizeMm);
  const cellW = q + GAP, cellH = q + LABEL + GAP;
  const cols = Math.max(1, Math.floor((W - 2 * M + GAP) / cellW));
  const rows = Math.max(1, Math.floor((H - 2 * M - HEAD + GAP) / cellH));
  const per = cols * rows;
  const pages = Math.ceil(codes.length / per);
  const unit = moduleMm(sizeMm);
  const sheets = [];
  for (let p = 0; p < pages; p++) {
    const slice = codes.slice(p * per, (p + 1) * per);
    const cells = slice.map((c, i) => {
      const x = M + (i % cols) * cellW, y = M + HEAD + Math.floor(i / cols) * cellH;
      const qr = symbolQr(c);
      return `<g transform="translate(${fmt(x)} ${fmt(y)})">
<rect width="${fmt(q)}" height="${fmt(q)}" fill="#FFFFFF" stroke="#CCCCCC" stroke-width="0.1"/>
<path transform="scale(${fmt(unit)})" d="${modulePath(qr)}" fill="#000000"/>
<text x="${fmt(q / 2)}" y="${fmt(q + 4)}" text-anchor="middle" font-family="Menlo, Consolas, monospace" font-size="3.6" font-weight="700" letter-spacing="0.6">${c}</text>
</g>`;
    }).join("\n");
    sheets.push(`<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}" shape-rendering="crispEdges">
<rect width="${W}" height="${H}" fill="#FFFFFF"/>
<text x="${M}" y="${M + 5}" font-family="Helvetica, Arial, sans-serif" font-size="4" font-weight="700">ATR plaque codes: ${esc(group)} · batch ${esc(batch)}</text>
<text x="${W - M}" y="${M + 5}" text-anchor="end" font-family="Helvetica, Arial, sans-serif" font-size="3.2">${esc(date)} · ${codes.length} codes · QR ${fmt(sizeMm)} mm, level M, v1 · page ${p + 1} of ${pages}</text>
${cells}
</svg>
`);
  }
  return sheets;
};

module.exports = { QUIET, MODULES, DEFAULT_SIZE_MM, symbolQr, qrSvg, mintCodes, insertSql, csv, claimCsv, contactSheets, totalMm, normaliseCode };
