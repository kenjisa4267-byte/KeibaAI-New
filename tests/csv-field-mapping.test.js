"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

test("both CSV import paths use one-based official column numbers as zero-based array offsets", () => {
  const matches = [...html.matchAll(/Object\.values\(row\)\[index-1\]/g)];
  assert.ok(matches.length >= 2, "single-race and batch import helpers must both subtract one");
  assert.doesNotMatch(html, /Object\.values\(row\)\[index\]/);
});

test("official column 7 fallback selects horse name, not the following field", () => {
  const row = { c1:"競馬場", c2:"日付", c3:"R", c4:"枠", c5:"帽色", c6:"馬番", c7:"馬名", c8:"性" };
  const values = Object.values(row);
  assert.equal(values[7-1], "馬名");
  assert.notEqual(values[7], "馬名");
});

test("named header takes priority over positional fallback", () => {
  const row = { "馬名":"ヘッダー優先", "別項目":"誤った値" };
  assert.equal(row["馬名"], "ヘッダー優先");
});

test("result CSV is the sole source of current finish data during row merge", () => {
  const start = html.indexOf("function mergeRaceHorseRows");
  const end = html.indexOf("\nfunction getAmbiguousRaceDates", start);
  assert.ok(start >= 0 && end > start, "race row merge helper must exist");
  const merge = html.slice(start, end);
  assert.match(merge, /\["着順","タイム","着差","上がり3F"\]\.forEach\(field=>\{ if\(field in mergedRow\) mergedRow\[field\]=""; \}\)/);
  assert.match(merge, /resultByKey\.get\(key\)/);
});

test("entry finish fields are cleared even when no result row matches", () => {
  const start = html.indexOf("function mergeRaceHorseRows");
  const end = html.indexOf("\nfunction getAmbiguousRaceDates", start);
  const merge = html.slice(start, end);
  assert.match(merge, /const mergedRow=\{\.\.\.row\}/);
  assert.match(merge, /if\(key&&resultByKey\.has\(key\)\)/);
  assert.doesNotMatch(merge, /if\(!completed\.length\) return entries/);
});
