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
      "競馬場,競走年月日,レース番号,馬番,馬名,騎手名\\n大井,20261118,11,1,A,騎手X\\n"
    ).buffer },
    { name: "horselist_b.csv", arrayBuffer: async () => new TextEncoder().encode(
      "競馬場,競走年月日,レース番号,馬番,馬名,騎手名\\n大井,20261118,11,1,A,騎手Y\\n"
    ).buffer }
  ];
  const result = await csv.importFiles(files);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].type, "horselist");
  assert.equal(result.conflicts[0].key, "大井|20261118|11|1");
});
