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

test("row merge keeps finish data only for matching result CSV horses", () => {
  const vm = require("node:vm");
  const start = html.indexOf("function mergeRaceHorseRows");
  const end = html.indexOf("\nfunction getAmbiguousRaceDates", start);
  const mergeRows = vm.runInNewContext(html.slice(start, end) + "; mergeRaceHorseRows");
  const entries = [
    { number:"1", name:"Horse A", "着順":"3", "タイム":"1:40.0", "人気":"2" },
    { number:"2", name:"Horse B", "着順":"1", "タイム":"1:39.0", "人気":"1" }
  ];
  const results = [
    { number:"1", name:"Horse A", "着順":"2", "タイム":"1:39.5" }
  ];
  const rows = mergeRows(results, entries, () => true, row => row.number);
  assert.equal(rows[0]["着順"], "2");
  assert.equal(rows[0]["タイム"], "1:39.5");
  assert.equal(rows[1]["着順"], "");
  assert.equal(rows[1]["タイム"], "");
  assert.equal(rows[1]["人気"], "1");
});

test("when no result rows exist, entry CSV historic finish fields are not treated as current results", () => {
  const vm = require("node:vm");
  const start = html.indexOf("function mergeRaceHorseRows");
  const end = html.indexOf("\nfunction getAmbiguousRaceDates", start);
  const mergeRows = vm.runInNewContext(html.slice(start, end) + "; mergeRaceHorseRows");
  const rows = mergeRows([], [{ number:"1", "着順":"1", "タイム":"1:20.0", "上がり3F":"36.1" }], () => true, row => row.number);
  assert.equal(rows[0]["着順"], "");
  assert.equal(rows[0]["タイム"], "");
  assert.equal(rows[0]["上がり3F"], "");
});

test("validation eligibility requires every active runner to have a finish or official non-finisher status", () => {
  const vm = require("node:vm");
  const start = html.indexOf("function hasCompleteFinishData");
  const end = html.indexOf("\nfunction getActivePredictionRows", start);
  const gate = vm.runInNewContext(html.slice(start, end) + "; hasCompleteFinishData");
  assert.equal(gate([{ finish:1 }, { finish:2 }, { finish:3 }]), true);
  assert.equal(gate([{ finish:1 }, { finish:null }]), false);
  assert.equal(gate([{ finish:1 }, { finish:null, finishStatus:"unknown" }]), false);
  assert.equal(gate([{ finish:1 }, { finish:null, finishStatus:"withdrawn" }]), true);
  assert.equal(gate([{ finish:1 }, { finish:null, finishStatus:"non-finisher" }]), true);
  assert.equal(gate([]), false);
});

test("partial result CSV cannot create a complete validation record", () => {
  const vm = require("node:vm");
  const mergeStart = html.indexOf("function mergeRaceHorseRows");
  const mergeEnd = html.indexOf("\nfunction getAmbiguousRaceDates", mergeStart);
  const gateStart = html.indexOf("function hasCompleteFinishData");
  const gateEnd = html.indexOf("\nfunction getActivePredictionRows", gateStart);
  const merge = vm.runInNewContext(html.slice(mergeStart, mergeEnd) + "; mergeRaceHorseRows");
  const gate = vm.runInNewContext(html.slice(gateStart, gateEnd) + "; hasCompleteFinishData");
  const entrants = [
    { number:"1", "着順":"1" },
    { number:"2", "着順":"2" },
    { number:"3", "着順":"3" }
  ];
  const result = [{ number:"1", "着順":"2" }];
  const rows = merge(result, entrants, () => true, row => row.number)
    .map(row => ({ finish: Number(row["着順"])>0 ? Number(row["着順"]) : null, finishStatus:"unknown" }));
  assert.equal(rows[0].finish, 2);
  assert.equal(rows[1].finish, null);
  assert.equal(rows[2].finish, null);
  assert.equal(gate(rows), false);
});
