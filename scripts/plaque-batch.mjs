#!/usr/bin/env node
// ─── Make a batch of QR plaque codes ──────────────────────────────
// Usage:
//   node scripts/plaque-batch.mjs --group bearded-dragon --count 100
//   node scripts/plaque-batch.mjs --group carpet-python --count 50 --size-mm 25 --batch expo-2027-carpet
//   node scripts/plaque-batch.mjs ... --existing used-codes.txt   (one code per line; never reused)
//   SUPABASE_URL=… SUPABASE_SECRET_KEY=… node scripts/plaque-batch.mjs ... --check-db
//       (also avoids every code already in plaques, and checks the group exists)
//
// Writes plaque-batches/<batch>/ (git-ignored):
//   codes.csv            code, url, group, batch
//   insert.sql           one transaction inserting the plaques (run it in the
//                        atr project's SQL editor; it fails as a whole if any
//                        code exists already)
//   qr/<CODE>.svg        one QR per code: HTTPS://ATR.PET/<CODE>, version 1,
//                        level M, 4-module quiet zone, black on white.
//                        --size-mm is the symbol itself (default 22 mm); the
//                        file is 29/21 of that wide including the quiet zone.
//   contact-sheet-N.svg  A4 proof sheets: every QR at real size with its code.
// QR only, no plaque artwork: the plaque design isn't settled.
// Codes are new: nothing here touches Supabase unless --check-db is given,
// and even then it only reads.

import fs from "node:fs";
import path from "node:path";
import { randomInt } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const Q = require("./lib/plaqueQr.cjs");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const args = process.argv.slice(2);
const arg = (name, dflt) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : dflt; };
const fail = (msg) => { console.error(msg); process.exit(1); };

const group = arg("--group", "");
const count = Number(arg("--count", ""));
const sizeMm = Number(arg("--size-mm", String(Q.DEFAULT_SIZE_MM)));
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" }); // YYYY-MM-DD, Sydney time
const batch = arg("--batch", `${group}-${today}`);
const outDir = path.resolve(arg("--out", path.join(ROOT, "plaque-batches", batch)));

if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(group) || group.length > 60) fail("--group must be a plaque group slug, e.g. bearded-dragon");
if (!Number.isInteger(count) || count < 1 || count > 5000) fail("--count must be a whole number from 1 to 5000");
if (!(sizeMm >= 10 && sizeMm <= 200)) fail("--size-mm must be between 10 and 200");
if (!/^[A-Za-z0-9._-]{1,80}$/.test(batch)) fail("--batch may use letters, digits, . _ - (up to 80)");
if (fs.existsSync(outDir) && fs.readdirSync(outDir).length) fail(`${path.relative(ROOT, outDir)} already exists; choose another --batch or --out`);

const taken = new Set();
const existing = arg("--existing", "");
if (existing) {
  for (const line of fs.readFileSync(existing, "utf8").split(/\r?\n/)) {
    const c = Q.normaliseCode(line.split(",")[0] || "");
    if (c) taken.add(c);
  }
}
if (args.includes("--check-db")) {
  const { config, rest } = await import("./lib/supabaseAdmin.mjs");
  const cfg = config();
  const g = await rest(cfg, `plaque_groups?select=slug&slug=eq.${encodeURIComponent(group)}`);
  if (!Array.isArray(g) || !g.length) fail(`No plaque group "${group}" in the atr project.`);
  for (let from = 0; ; from += 1000) {
    const rows = await rest(cfg, "plaques?select=code&order=code", { headers: { Range: `${from}-${from + 999}` } });
    for (const r of rows || []) taken.add(r.code);
    if (!rows || rows.length < 1000) break;
  }
}

const codes = Q.mintCodes(count, { taken, randomInt });
fs.mkdirSync(path.join(outDir, "qr"), { recursive: true });
fs.writeFileSync(path.join(outDir, "codes.csv"), Q.csv(codes, { group, batch }));
fs.writeFileSync(path.join(outDir, "insert.sql"), Q.insertSql(codes, { group, batch }));
for (const c of codes) fs.writeFileSync(path.join(outDir, "qr", `${c}.svg`), Q.qrSvg(c, { sizeMm }));
const sheets = Q.contactSheets(codes, { sizeMm, group, batch, date: today });
sheets.forEach((s, i) => fs.writeFileSync(path.join(outDir, `contact-sheet-${i + 1}.svg`), s));

console.log(`${codes.length} codes for ${group} (batch ${batch}) → ${path.relative(ROOT, outDir) || outDir}`);
console.log(`  QR: ${sizeMm} mm symbol, ${Q.totalMm(sizeMm).toFixed(2)} mm with the quiet zone; version 1, level M`);
console.log(`  ${sheets.length} contact sheet${sheets.length === 1 ? "" : "s"}; insert.sql not run (${taken.size} codes avoided)`);
