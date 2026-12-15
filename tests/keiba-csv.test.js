"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "keiba-csv.js"), "utf8");
const context = { window: {} };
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
