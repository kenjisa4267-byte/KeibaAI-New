"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "keiba-csv.js"), "utf8");
const context = { window: {}, TextDecoder };
vm.runInNewContext(source, context);
const csv = context.window.KeibaCSV;

test("CSV merge keeps identical horse numbers isolated by venue, date, and race", () => {
  const rows = csv.mergeRecords([
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "11", 馬番: "1", 馬名: "A" },
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "12", 馬番: "1", 馬名: "B" },
    { 競馬場: "園田", 競走年月日: "20261118", レース番号: "11", 馬番: "1", 馬名: "C" },
    { 競馬場: "大井", 競走年月日: "20261119", レース番号: "11", 馬番: "1", 馬名: "D" }
  ], "horselist");
  assert.equal(rows.length, 4);
  assert.deepEqual(Array.from(rows, row => row.馬名), ["A", "B", "C", "D"]);
});

test("CSV merge drops horse rows without a complete race identity instead of using a partial key", () => {
  const rows = csv.mergeRecords([
    { 競馬場: "大井", 競走年月日: "20261118", 馬番: "1", 馬名: "missing race" },
    { 競馬場: "大井", レース番号: "11", 馬番: "2", 馬名: "missing date" },
    { 競走年月日: "20261118", レース番号: "11", 馬番: "3", 馬名: "missing venue" },
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "11", 馬番: "4", 馬名: "valid" }
  ], "horselist");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].馬名, "valid");
});

test("CSV merge combines non-empty columns for the same horse within one exact race only", () => {
  const rows = csv.mergeRecords([
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "11", 馬番: "1", 馬名: "A", 騎手名: "" },
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "11", 馬番: "1", 馬名: "A", 騎手名: "騎手X" },
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "12", 馬番: "1", 馬名: "B", 騎手名: "騎手Y" }
  ], "horselist");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].騎手名, "騎手X");
  assert.equal(rows[1].騎手名, "騎手Y");
});

test("CSV merge reports conflicting non-empty values and keeps the first value", () => {
  const conflicts = [];
  const rows = csv.mergeRecords([
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "11", 馬番: "1", 馬名: "A", 騎手名: "騎手X" },
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "11", 馬番: "1", 馬名: "A", 騎手名: "騎手Y" }
  ], "horselist", conflicts);
  assert.equal(rows[0].騎手名, "騎手X");
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].field, "騎手名");
  assert.deepEqual(Array.from(conflicts[0].values), ["騎手X", "騎手Y"]);
  assert.equal(conflicts[0].key, "大井|20261118|11|1");
});

test("CSV merge fills blank values without flagging a conflict", () => {
  const conflicts = [];
  const rows = csv.mergeRecords([
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "11", 馬番: "1", 馬名: "A", 騎手名: "" },
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "11", 馬番: "1", 馬名: "A", 騎手名: "騎手Y" }
  ], "horselist", conflicts);
  assert.equal(rows[0].騎手名, "騎手Y");
  assert.equal(conflicts.length, 0);
});

test("importFiles exposes conflicts so the app can block affected races", async () => {
  const files = [
    { name: "horselist_a.csv", arrayBuffer: async () => new TextEncoder().encode(
      "競馬場,競走年月日,レース番号,馬番,馬名,騎手名\n大井,20261118,11,1,A,騎手X\n"
    ).buffer },
    { name: "horselist_b.csv", arrayBuffer: async () => new TextEncoder().encode(
      "競馬場,競走年月日,レース番号,馬番,馬名,騎手名\n大井,20261118,11,1,A,騎手Y\n"
    ).buffer }
  ];
  const result = await csv.importFiles(files);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].type, "horselist");
  assert.equal(result.conflicts[0].key, "大井|20261118|11|1");
});


test("CSV merge reports horse identity conflicts when the same horse number has a different name", () => {
  const conflicts = [];
  const rows = csv.mergeRecords([
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "11", 馬番: "1", 馬名: "A" },
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "11", 馬番: "1", 馬名: "B" }
  ], "horselist", conflicts);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].馬名, "A");
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].field, "馬名");
});

test("CSV merge reports result conflicts and race-list conflicts separately", () => {
  const resultConflicts = [];
  const resultRows = csv.mergeRecords([
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "11", 馬番: "1", 馬名: "A", 着順: "1" },
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "11", 馬番: "1", 馬名: "A", 着順: "2" }
  ], "result", resultConflicts);
  assert.equal(resultRows[0].着順, "1");
  assert.equal(resultConflicts.length, 1);
  assert.equal(resultConflicts[0].type, "result");
  const raceConflicts = [];
  const raceRows = csv.mergeRecords([
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "11", 距離: "1600" },
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "11", 距離: "1800" }
  ], "racelist", raceConflicts);
  assert.equal(raceRows[0].距離, "1600");
  assert.equal(raceConflicts.length, 1);
  assert.equal(raceConflicts[0].type, "racelist");
  assert.equal(raceConflicts[0].key, "大井|20261118|11");
});

test("CSV rows from different races do not create false conflicts", () => {
  const conflicts = [];
  const rows = csv.mergeRecords([
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "11", 馬番: "1", 馬名: "A", 騎手名: "騎手X" },
    { 競馬場: "大井", 競走年月日: "20261118", レース番号: "12", 馬番: "1", 馬名: "B", 騎手名: "騎手Y" },
    { 競馬場: "園田", 競走年月日: "20261118", レース番号: "11", 馬番: "1", 馬名: "C", 騎手名: "騎手Z" }
  ], "horselist", conflicts);
  assert.equal(rows.length, 3);
  assert.equal(conflicts.length, 0);
});

test("importFiles reports conflicts from result and race-list files and keeps other races usable", async () => {
  const makeFile = (name, content) => ({
    name,
    arrayBuffer: async () => new TextEncoder().encode(content).buffer
  });
  const files = [
    makeFile("horselist_a.csv",
      "競馬場,競走年月日,レース番号,馬番,馬名\n大井,20261118,11,1,A\n大井,20261118,12,1,B\n"),
    makeFile("horselist_result_a.csv",
      "競馬場,競走年月日,レース番号,馬番,馬名,着順\n大井,20261118,11,1,A,1\n"),
    makeFile("horselist_result_b.csv",
      "競馬場,競走年月日,レース番号,馬番,馬名,着順\n大井,20261118,11,1,A,2\n"),
    makeFile("racelist_a.csv",
      "競馬場,競走年月日,レース番号,距離\n大井,20261118,11,1600\n大井,20261118,12,1200\n"),
    makeFile("racelist_b.csv",
      "競馬場,競走年月日,レース番号,距離\n大井,20261118,11,1800\n")
  ];
  const result = await csv.importFiles(files);
  assert.equal(result.conflicts.length, 2);
  assert.deepEqual(Array.from(result.conflicts, conflict => conflict.type).sort(), ["racelist", "result"]);
  assert.deepEqual(Array.from(result.races, race => race.レース番号), ["11", "12"]);
  assert.equal(result.horses.length, 2);
});

test("conflicted race key helper maps horse-level and race-level conflicts to the same race", () => {
  const keys = csv.getConflictedRaceKeys([
    { type:"horselist", key:" 大井 | 2026/11/18 | 011 | 3" },
    { type:"result", key:"大井|20261118|11|3" },
    { type:"racelist", key:"園田|20261118|12" },
    { type:"horselist", key:"大井|20261118" },
    { type:"horselist", key:"|||1" }
  ]);
  assert.equal(keys.size, 2);
  assert.equal(keys.has("大井|20261118|11"), true);
  assert.equal(keys.has("園田|20261118|12"), true);
  assert.equal(keys.has("大井|20261118|12"), false);
});

test("conflicted race key helper normalizes full-width digits and ignores incomplete keys", () => {
  const keys = csv.getConflictedRaceKeys([
    { key:"大井|２０２６１１１８|１１|馬名" },
    { key:"大井||１１|馬名" },
    { key:"|20261118|11|馬名" }
  ]);
  assert.equal(keys.size, 1);
  assert.equal(keys.has("大井|20261118|11"), true);
});

test("importFiles exposes the headers of every selected CSV file", async () => {
  const makeFile = (name, content) => ({
    name,
    arrayBuffer: async () => new TextEncoder().encode(content).buffer
  });
  const result = await csv.importFiles([
    makeFile("202611_horselist.csv", "競馬場,競走年月日,レース番号,馬番,馬名\n大井,20261118,11,1,A\n"),
    makeFile("202611_horselist_result.csv", "競馬場,競走年月日,レース番号,馬番,馬名,着順\n大井,20261118,11,1,A,1\n"),
    makeFile("202611_racelist.csv", "競馬場,競走年月日,レース番号\n大井,20261118,11\n")
  ]);
  assert.equal(result.schemas.length, 3);
  assert.deepEqual(Array.from(result.schemas, schema => schema.type), ["horselist","result","racelist"]);
  assert.deepEqual(Array.from(result.schemas[0].headers), ["競馬場","競走年月日","レース番号","馬番","馬名"]);
  assert.equal(result.schemas[1].name, "202611_horselist_result.csv");
});
