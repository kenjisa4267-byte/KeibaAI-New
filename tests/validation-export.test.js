"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

test("validation CSV exports the exact labels produced by the AI model", () => {
  assert.match(html, /h\.breakdown\["全成績・能力"\]\?\.score/);
  assert.match(html, /h\.breakdown\["競馬場成績"\]\?\.score/);
  assert.match(html, /h\.breakdown\["距離成績"\]\?\.score/);
  assert.match(html, /h\.breakdown\["騎手評価"\]\?\.score/);
});

test("validation CSV does not use obsolete factor labels", () => {
  assert.doesNotMatch(html, /h\.breakdown\["全成績"\]\?\.score/);
  assert.doesNotMatch(html, /h\.breakdown\["騎手成績"\]\?\.score/);
});

test("prediction CSV exports all six current model factors", () => {
  const start = html.indexOf("function exportPredictionHistory()");
  const end = html.indexOf("\n}\n", start);
  assert.ok(start >= 0 && end > start, "prediction export function must exist");
  const exporter = html.slice(start, end);
  for (const label of ["全成績・能力", "競馬場成績", "距離成績", "騎手評価", "距離・コース適性", "人気度"]) {
    assert.ok(exporter.includes(label), "prediction CSV must include " + label);
    assert.ok(exporter.includes('h.breakdown["' + label + '"]?.score'), "prediction CSV must read " + label + " from the matching factor key");
  }
});

test("prediction CSV does not read obsolete factor labels", () => {
  const start = html.indexOf("function exportPredictionHistory()");
  const end = html.indexOf("\n}\n", start);
  const exporter = html.slice(start, end);
  assert.doesNotMatch(exporter, /h\.breakdown\["全成績"\]/);
  assert.doesNotMatch(exporter, /h\.breakdown\["騎手成績"\]/);
});



test("validation CSV summary rows align the final result-source column with all 29 headers", () => {
  const start = html.indexOf("function exportRaceHistory()");
  const end = html.indexOf("\\nfunction getCurrentRacePaybacks()", start);
  assert.ok(start >= 0 && end > start, "validation exporter must exist");
  const exporter = html.slice(start, end);
  assert.ok(exporter.includes("結果データ区分"), "header includes result-source column");
  assert.ok(exporter.includes('...Array(15).fill("")'), "summary row reserves all 15 horse-detail columns");
  assert.ok(exporter.includes('x.resultSource==="payback_trifecta"?"3連単のみ":"全頭着順"'), "result-source value follows the 15 blank cells");
});
