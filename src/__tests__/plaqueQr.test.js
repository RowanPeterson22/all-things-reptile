/**
 * @jest-environment node
 */
// QR plaques: the batch script's core (scripts/lib/plaqueQr.cjs). The settled
// spec: HTTPS://ATR.PET/XXXX, version 1, level M, 4-module quiet zone, black
// on white, size a parameter (default 22 mm). No plaque artwork.
const Q = require("../../scripts/lib/plaqueQr.cjs");

test("every code is a version 1, 21 × 21 symbol", () => {
  for (const c of ["2222", "ZZZZ", "AB2C", "w9xk"]) {
    const qr = Q.symbolQr(c);
    expect(qr.size).toBe(21);
    expect(qr.text).toBe(`HTTPS://ATR.PET/${c.toUpperCase()}`);
  }
  expect(() => Q.symbolQr("AB0C")).toThrow();
});

test("SVG: size is the symbol, quiet zone 4 modules, black on white only", () => {
  const svg = Q.qrSvg("AB2C");
  expect(svg).toContain('viewBox="0 0 29 29"');
  expect(svg).toContain('width="30.381mm"');
  expect(Q.qrSvg("AB2C", { sizeMm: 21 })).toContain('width="29mm"');
  expect((svg.match(/fill="#[0-9A-F]{6}"/g) || []).sort()).toEqual(['fill="#000000"', 'fill="#FFFFFF"']);
  // Every dark rectangle sits inside the 4-module quiet zone.
  const d = svg.match(/<path d="([^"]+)"/)[1];
  for (const m of d.matchAll(/M(\d+) (\d+)h(\d+)/g)) {
    const [x, y, w] = [Number(m[1]), Number(m[2]), Number(m[3])];
    expect(x).toBeGreaterThanOrEqual(4);
    expect(y).toBeGreaterThanOrEqual(4);
    expect(x + w).toBeLessThanOrEqual(25);
    expect(y).toBeLessThanOrEqual(24);
  }
  expect(svg).not.toMatch(/<image|<text/);
});

test("minted codes are unique, valid and avoid taken ones", () => {
  let n = 0;
  const seq = (m) => (n++ * 7) % m;
  const taken = new Set(["2222"]);
  const codes = Q.mintCodes(500, { taken, randomInt: (m) => Math.floor(Math.random() * m) });
  expect(new Set(codes).size).toBe(500);
  for (const c of codes) expect(/^[2-9ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/.test(c)).toBe(true);
  expect(Q.mintCodes(3, { taken, randomInt: seq })).not.toContain("2222");
  expect(() => Q.mintCodes(0, { randomInt: seq })).toThrow();
  expect(() => Q.mintCodes(2, { randomInt: () => 0 })).toThrow(/enough/);
});

test("insert SQL is one transaction with quoted values", () => {
  const sql = Q.insertSql(["AB2C", "ZZ9Z"], { group: "bearded-dragon", batch: "o'brien" });
  expect(sql).toMatch(/^-- .*\nbegin;/m);
  expect(sql).toContain("('AB2C', null, 'bearded-dragon', 'o''brien', null)");
  const sp = Q.insertSql(["AB2C"], { species: "pygmy-bearded-dragon", batch: "b", hashes: { AB2C: "pbkdf2-sha256$100000$salt$hash" } });
  expect(sp).toContain("('AB2C', 'pygmy-bearded-dragon', null, 'b', 'pbkdf2-sha256$100000$salt$hash')");
  expect(sql.trim().endsWith("commit;")).toBe(true);
  expect(sql).not.toMatch(/on conflict/i);
});

test("A4 contact sheets hold every code", () => {
  const codes = Q.mintCodes(45, { randomInt: (m) => Math.floor(Math.random() * m) });
  const sheets = Q.contactSheets(codes, { group: "g", batch: "b", date: "2026-12-20" });
  expect(sheets).toHaveLength(2);
  expect(sheets[0]).toContain('width="210mm" height="297mm"');
  for (const c of codes) expect(sheets.join("")).toContain(`>${c}</text>`);
});
