"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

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
  const end = html.indexOf("function getCurrentRacePaybacks()", start);
  assert.ok(start >= 0 && end > start, "validation exporter must exist");
  const exporter = html.slice(start, end);
  assert.ok(exporter.includes("結果データ区分"), "header includes result-source column");
  assert.ok(exporter.includes('...Array(15).fill("")'), "summary row reserves all 15 horse-detail columns");
  assert.ok(exporter.includes('x.resultSource==="payback_trifecta"?"3連単のみ":"全頭着順"'), "result-source value follows the 15 blank cells");
});


test("validation CSV exporter emits 29 fields for summary and horse rows at runtime", () => {
  const start = html.indexOf("function exportRaceHistory()");
  const end = html.indexOf("function getCurrentRacePaybacks()", start);
  assert.ok(start >= 0 && end > start, "validation exporter must exist");
  const source = html.slice(start, end);
  let csvText = "";
  class BlobStub {
    constructor(parts) { this.parts = parts; }
  }
  const history = [
    {
      label: "大井 11R", savedAt: "2026-12-18T01:00:00Z", count: 1,
      finishedCount: 1, actualTop3Count: 1, top3Hits: 1, rankError: 0,
      winnerHit: true, resultSource: "all_finish",
      horseDetails: [{
        gate: 1, number: 1, name: "テスト馬", jockeyName: "騎手",
        carriedWeight: 56, predictedRank: 1, actualFinish: 1,
        rankDifference: 0, score: 90, breakdown: {
          "全成績・能力": { score: 90 }, "競馬場成績": { score: 80 },
          "距離成績": { score: 70 }, "騎手評価": { score: 60 }
        }, dataCoverage: 4, startsUsed: 3
      }]
    },
    {
      label: "園田 10R", savedAt: "2026-12-18T02:00:00Z", count: 3,
      finishedCount: 3, actualTop3Count: 3, top3Hits: 2, rankError: 1,
      winnerHit: false, resultSource: "payback_trifecta", horseDetails: []
    }
  ];
  const context = {
    KEIBA_HISTORY_KEY: "history",
    localStorage: { getItem: () => JSON.stringify(history) },
    alert: message => assert.fail(String(message)),
    Blob: BlobStub,
    URL: { createObjectURL: blob => { csvText = blob.parts.join(""); return "blob:test"; }, revokeObjectURL: () => {} },
    document: {
      createElement: () => ({ click() {}, remove() {}, set href(value) {}, set download(value) {} }),
      body: { appendChild() {} }
    },
    setTimeout() {}
  };
  vm.createContext(context);
  vm.runInContext(source + "\nexportRaceHistory();", context);
  const lines = csvText.replace(/^\\uFEFF/, "").split("\\r\\n");
  assert.equal(lines.length, 4, "header, two summary rows, and one horse row");
  const fieldCounts = lines.map(line => line.split(",").length);
  assert.deepEqual(fieldCounts, [29, 29, 29, 29]);
  assert.match(lines[2], /3連単のみ/, "trifecta-only result source is retained");
});
