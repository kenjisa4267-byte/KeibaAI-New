"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { TextDecoder } = require("node:util");

const source = fs.readFileSync(path.join(__dirname, "..", "keiba-csv.js"), "utf8");
const context = { window: {}, TextDecoder };
vm.runInNewContext(source, context);
const csv = context.window.KeibaCSV;

test("CSV parser handles commas, escaped quotes, and quoted newlines", () => {
  const rows = csv.parseCSV('馬名,レース名,備考\r\n"馬A","春,特別","""注目"""\r\n"馬B","夏特別","1行目\n2行目"\r\n');
  assert.equal(rows.length, 3);
  assert.equal(rows[1][1], "春,特別");
  assert.equal(rows[1][2], '"注目"');
  assert.equal(rows[2][2], "1行目\n2行目");
});

test("CSV parser supports CR-only and CRLF line endings, including quoted fields", () => {
  const crOnly = csv.parseCSV('馬名,備考\r"馬A","1行目\r2行目"\r"馬B",通常\r');
  assert.deepEqual(Array.from(crOnly, row => Array.from(row)), [
    ["馬名", "備考"],
    ["馬A", "1行目\r2行目"],
    ["馬B", "通常"]
  ]);
  const crlf = csv.parseCSV('馬名,備考\r\n"馬C",引用\r\n');
  assert.deepEqual(Array.from(crlf, row => Array.from(row)), [["馬名", "備考"], ["馬C", "引用"]]);
});

test("file classifier distinguishes the four supported CSV types", () => {
  assert.equal(csv.classify("202611_horselist.csv"), "horselist");
  assert.equal(csv.classify("202611_racelist.csv"), "racelist");
  assert.equal(csv.classify("202611_horselist_result.csv"), "result");
  assert.equal(csv.classify("202611_payback.csv"), "payback");
  assert.equal(csv.classify("notes.csv"), "unknown");
});

test("duplicate horse rows merge by venue, date, race, and horse number", () => {
  const merged = csv.mergeRecords([
    {競馬場:"水沢",競走年月日:"20261101",レース番号:"3",馬番:"5",馬名:"馬A",騎手:"騎手A"},
    {競馬場:"水沢",競走年月日:"20261101",レース番号:"3",馬番:"5",馬名:"馬A",距離:"1400"}
  ], "horselist");
  assert.equal(merged.length, 1);
  assert.equal(merged[0].騎手, "騎手A");
  assert.equal(merged[0].距離, "1400");
});

test("importFiles separates datasets and deduplicates repeated race/payback rows", async () => {
  const makeFile = (name, body) => ({
    name,
    arrayBuffer: async () => Buffer.from(body, "utf8")
  });
  const files = [
    makeFile("horselist.csv", "競馬場,競走年月日,レース番号,馬番,馬名\n水沢,20261101,3,5,馬A\n"),
    makeFile("racelist.csv", "競馬場,競走年月日,レース番号,レース名\n水沢,20261101,3,特別\n"),
    makeFile("racelist_copy.csv", "競馬場,競走年月日,レース番号,レース名\n水沢,20261101,3,特別\n"),
    makeFile("payback.csv", "競馬場,競走年月日,レース番号,馬複組番1,馬複組番2,馬複払戻金（円）,３連単組番馬番1,３連単組番馬番2,３連単組番馬番3\n水沢,20261101,3,5,7,840,5,7,2\n"),
    makeFile("payback_extra.csv", "競馬場,競走年月日,レース番号,馬複組番1,馬複組番2,馬複払戻金（円）,３連単組番馬番1,３連単組番馬番2,３連単組番馬番3\n水沢,20261101,3,,,,5,7,3\n"),
    makeFile("payback_duplicate.csv", "競馬場,競走年月日,レース番号,馬複組番1,馬複組番2,馬複払戻金（円）,３連単組番馬番1,３連単組番馬番2,３連単組番馬番3\n水沢,20261101,3,5,7,840,5,7,2\n"),
    makeFile("readme.csv", "memo\nignored\n")
  ];
  const result = await csv.importFiles(files);
  assert.equal(result.horses.length, 1);
  assert.equal(result.races.length, 1);
  assert.equal(result.paybacks.length, 2);
  assert.equal(result.paybacks[0]["馬複払戻金（円）"], "840");
  assert.equal(Array.from(result.paybacks, row => row["３連単組番馬番3"]).join(","), "2,3");
  assert.equal(result.counts.racelist, 2);
});

test("rows with incomplete identity keys are not merged into one record", () => {
  const mergedHorses = csv.mergeRecords([
    {競馬場:"水沢",競走年月日:"20261101",レース番号:"3",馬名:""},
    {競馬場:"水沢",競走年月日:"20261101",レース番号:"3",馬番:"",馬名:""}
  ], "horselist");
  const mergedRaces = csv.mergeRecords([
    {競馬場:"水沢",競走年月日:"20261101",レース番号:""},
    {競馬場:"水沢",競走年月日:"20261101",レース番号:""}
  ], "racelist");
  assert.equal(mergedHorses.length, 0);
  assert.equal(mergedRaces.length, 0);
});

test("CSV parser rejects an unclosed quoted field", () => {
  assert.throws(() => csv.parseCSV('馬名,備考\n"馬A,引用符が閉じていない'), /引用符が閉じられていません/);
});


test("CSV parser rejects stray quotes and characters after a closing quote", () => {
  assert.throws(() => csv.parseCSV('馬名,備考\n馬"A,注記'), /引用符の位置が正しくありません/);
  assert.throws(() => csv.parseCSV('"馬A"x,注記'), /閉じ引用符の後に不正な文字/);
  assert.deepEqual(Array.from(csv.parseCSV('馬名,備考\n"馬A"  ,注記'), row => Array.from(row)), [["馬名","備考"],["馬A","注記"]]);
});

test("file reader decodes UTF-8 BOM and Shift_JIS CSV files", async () => {
  const makeFile = (name, bytes) => ({
    name,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  });
  const utf8 = Buffer.from("\uFEFF競馬場,馬名\n水沢,馬A\n", "utf8");
  const shiftJis = Uint8Array.from([
    0x8b,0xa3,0x94,0x6e,0x8f,0xea,0x2c,0x94,0x6e,0x96,0xbc,0x0d,0x0a,
    0x90,0x85,0x91,0xf2,0x2c,0x94,0x6e,0x42,0x0d,0x0a
  ]);
  const utf8Result = await csv.readFile(makeFile("utf8.csv", utf8));
  assert.equal(utf8Result.records[0]["競馬場"], "水沢");
  assert.equal(utf8Result.records[0]["馬名"], "馬A");
  const shiftJisResult = await csv.readFile(makeFile("shift_jis.csv", shiftJis));
  assert.equal(shiftJisResult.records[0]["競馬場"], "水沢");
  assert.equal(shiftJisResult.records[0]["馬名"], "馬B");
});

test("overlapping CSV files flag conflicting horse data only for the affected race", async () => {
  const makeFile = (name, body) => ({
    name,
    arrayBuffer: async () => Buffer.from(body, "utf8")
  });
  const result = await csv.importFiles([
    makeFile("202611_horselist.csv",
      "競馬場,競走年月日,レース番号,馬番,馬名,騎手名\n水沢,20261101,3,5,馬A,騎手A\n水沢,20261101,4,2,馬B,騎手B\n"),
    makeFile("202612_horselist.csv",
      "競馬場,競走年月日,レース番号,馬番,馬名,騎手名\n水沢,20261101,3,5,馬A,騎手C\n水沢,20261102,3,5,馬A,騎手A\n")
  ]);
  assert.equal(result.horses.length, 3);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].field, "騎手名");
  const blocked = csv.getConflictedRaceKeys(result.conflicts);
  assert.equal(blocked.has("水沢|20261101|3"), true);
  assert.equal(blocked.has("水沢|20261102|3"), false);
  assert.equal(blocked.has("水沢|20261101|4"), false);
});

test("conflicting duplicate result rows block only their own race", async () => {
  const makeFile = (name, body) => ({
    name,
    arrayBuffer: async () => Buffer.from(body, "utf8")
  });
  const result = await csv.importFiles([
    makeFile("202611_horselist_result.csv",
      "競馬場,競走年月日,レース番号,馬番,馬名,着順\\n水沢,20261101,3,5,馬A,1\\n水沢,20261101,3,5,馬A,2\\n水沢,20261101,4,2,馬B,1\\n")
  ]);
  const blocked = csv.getConflictedRaceKeys(result.conflicts);
  assert.equal(blocked.has("水沢|20261101|3"), true, "contradictory finish values for one horse must block that race");
  assert.equal(blocked.has("水沢|20261101|4"), false, "an unrelated race must remain eligible");
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].field, "着順");
});
test("same venue and race number on different dates remain separate across monthly files", async () => {
  const makeFile = (name, body) => ({
    name,
    arrayBuffer: async () => Buffer.from(body, "utf8")
  });
  const result = await csv.importFiles([
    makeFile("202611_horselist.csv",
      "競馬場,競走年月日,レース番号,馬番,馬名\n水沢,20261101,3,5,馬A\n"),
    makeFile("202612_horselist.csv",
      "競馬場,競走年月日,レース番号,馬番,馬名\n水沢,20261201,3,5,馬A\n")
  ]);
  assert.equal(result.horses.length, 2);
  assert.deepEqual(
    Array.from(result.horses, row => row["競走年月日"]).sort(),
    ["20261101", "20261201"]
  );
  assert.equal(result.conflicts.length, 0);
});

test("duplicate keys normalize date separators and zero-padded numeric identifiers", () => {
  const merged = csv.mergeRecords([
    {競馬場:"水沢",競走年月日:"2026/11/01",レース番号:"03",馬番:"05",馬名:"馬A",騎手名:"騎手A"},
    {競馬場:"水沢",競走年月日:"20261101",レース番号:"3",馬番:"5",馬名:"馬A",距離:"1400"}
  ], "horselist");
  assert.equal(merged.length, 1);
  assert.equal(merged[0].騎手名, "騎手A");
  assert.equal(merged[0].距離, "1400");
});
