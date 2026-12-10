"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const start = html.indexOf("function saveRaceHistoryAndRender(");
const end = html.indexOf("function exportRaceHistory()", start);
assert.ok(start >= 0 && end > start, "validation metric functions exist");
const source = html.slice(start, end);

function makeContext() {
  let stored = "[]";
  const context = {
    document: { getElementById: id => ({ value: id === "place" ? "東京" : id === "race" ? "11" : "20261201" }) },
    localStorage: {
      getItem: () => stored,
      setItem: (_key, value) => { stored = value; }
    },
    KEIBA_HISTORY_KEY: "keibaAI.raceHistory.v1",
    raceType: "JRA",
    raceContext: {},
    syncRaceTypeWithVenue: () => {},
    escapeHTML: value => String(value),
    renderRaceHistory: rows => "history:" + rows.length
  };
  vm.runInNewContext(source, context);
  return {
    context,
    getHistory: () => JSON.parse(stored)
  };
}

test("tied top-three finishers are all counted in the coverage denominator", () => {
  const { context, getHistory } = makeContext();
  const predictions = [
    { name: "同名馬", number: 1, predictedRank: 1, finish: 5, score: 9 },
    { name: "同名馬", number: 2, predictedRank: 2, finish: 1, score: 8 },
    { name: "馬C", number: 3, predictedRank: 3, finish: 2, score: 7 },
    { name: "馬D", number: 4, predictedRank: 4, finish: 3, score: 6 },
    { name: "馬E", number: 5, predictedRank: 5, finish: 3, score: 5 }
  ];
  const actual = predictions.filter(h => h.finish > 0);
  context.saveRaceHistoryAndRender(predictions, actual);
  const record = getHistory()[0];
  assert.equal(record.actualTop3Count, 4);
  assert.equal(record.top3Hits, 2);
  assert.equal(record.rankError, 1.8);
});

test("winner hit uses horse number when names are duplicated", () => {
  const { context, getHistory } = makeContext();
  const predictions = [
    { name: "同名馬", number: 1, predictedRank: 1, finish: 2, score: 9 },
    { name: "同名馬", number: 2, predictedRank: 2, finish: 1, score: 8 }
  ];
  context.saveRaceHistoryAndRender(predictions, predictions);
  assert.equal(getHistory()[0].winnerHit, false);
});

test("either horse in a dead heat for first is counted as the predicted winner", () => {
  const { context, getHistory } = makeContext();
  const predictions = [
    { name: "勝ち馬B", number: 2, predictedRank: 1, finish: 1, score: 9 },
    { name: "勝ち馬A", number: 1, predictedRank: 2, finish: 1, score: 8 },
    { name: "馬C", number: 3, predictedRank: 3, finish: 3, score: 7 }
  ];
  context.saveRaceHistoryAndRender(predictions, predictions);
  assert.equal(getHistory()[0].winnerHit, true);
});

test("validation CSV keeps the actual top-three count column aligned on horse rows", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes('["馬別",x.label,x.savedAt,x.count,x.finishedCount ?? x.count,x.actualTop3Count ?? Math.min(3, x.count || 3),x.distance||""'));
});

test("recent history shows the actual top-three denominator for short fields", () => {
  const { context } = makeContext();
  const rendered = context.renderRaceHistory([
    { label: "2頭立て", count: 2, actualTop3Count: 2, top3Hits: 2, winnerHit: true, rankError: 0 }
  ]);
  assert.ok(rendered.includes("2/2"));
});

test("same horse names are disambiguated by horse number when available", () => {
  const { context, getHistory } = makeContext();
  const predictions = [
    { name: "同名馬", number: 1, predictedRank: 1, finish: 5, score: 9 },
    { name: "同名馬", number: 2, predictedRank: 2, finish: 1, score: 8 },
    { name: "馬C", number: 3, predictedRank: 3, finish: 2, score: 7 },
    { name: "馬D", number: 4, predictedRank: 4, finish: 3, score: 6 }
  ];
  const actual = predictions.filter(h => h.finish > 0);
  context.saveRaceHistoryAndRender(predictions, actual);
  const record = getHistory()[0];
  assert.equal(record.top3Hits, 2);
  assert.equal(record.rankError, 1.75);
});

test("top-three coverage uses the number of actual top-three finishers", () => {
  const { context } = makeContext();
  const rendered = context.renderRaceHistory([
    { count: 5, actualTop3Count: 4, top3Hits: 3, winnerHit: true, rankError: 1.5 }
  ]);
  assert.ok(rendered.includes("75.0%"));
});

test("legacy history without actualTop3Count retains a safe denominator fallback", () => {
  const { context } = makeContext();
  const rendered = context.renderRaceHistory([
    { count: 2, top3Hits: 2, winnerHit: true, rankError: 0 }
  ]);
  assert.ok(rendered.includes("100.0%"));
});

const finishStart = html.indexOf("function parseFinishValue(");
const finishEnd = html.indexOf("async function importNARCSV()", finishStart);
assert.ok(finishStart >= 0 && finishEnd > finishStart, "finish rank parser exists");
const finishContext = {};
vm.runInNewContext(html.slice(finishStart, finishEnd), finishContext);

test("finish rank parser accepts numeric ranks and tied-finish annotations", () => {
  assert.equal(finishContext.parseFinishValue("1"), 1);
  assert.equal(finishContext.parseFinishValue("1.0"), 1);
  assert.equal(finishContext.parseFinishValue("2着"), 2);
  assert.equal(finishContext.parseFinishValue("3（同着）"), 3);
  assert.equal(finishContext.parseFinishValue("4 (降着)"), 4);
});

test("finish rank parser excludes non-finish statuses and malformed decimals", () => {
  for (const status of ["", "取消", "除外", "中止", "競走中止", "失格", "1.5", "0", "-1"]) {
    assert.equal(finishContext.parseFinishValue(status), null, status);
  }
});

test("withdrawals and non-finishers are classified separately", () => {
  for (const status of ["取消", "除外", "競走除外", "発走除外", "競走取止", "取止"]) {
    assert.equal(finishContext.getFinishStatus(status), "withdrawn", status);
  }
  for (const status of ["中止", "競走中止", "失格"]) {
    assert.equal(finishContext.getFinishStatus(status), "non-finisher", status);
  }
  for (const status of ["", "未確定", "1着", "4着"]) {
    assert.equal(finishContext.getFinishStatus(status), "unknown", status);
  }
  assert.equal(finishContext.isKnownNonFinisher("取消"), true);
  assert.equal(finishContext.isKnownNonFinisher("競走中止"), true);
  assert.equal(finishContext.isKnownNonFinisher("未確定"), false);
});

const completenessStart = html.indexOf("function hasCompleteFinishData(");
const completenessEnd = html.indexOf("function getFinishedPredictionRows(", completenessStart);
assert.ok(completenessStart >= 0 && completenessEnd > completenessStart, "finish completeness function exists");
const completenessContext = {};
vm.runInNewContext(html.slice(completenessStart, completenessEnd), completenessContext);

test("a race remains eligible when all non-finishers have explicit statuses", () => {
  assert.equal(completenessContext.hasCompleteFinishData([
    { finish: 1, finishStatus: "finished" },
    { finish: 2, finishStatus: "finished" },
    { finish: null, finishStatus: "non-finisher" }
  ]), true);
});

test("a blank or unknown finish status still blocks race validation", () => {
  assert.equal(completenessContext.hasCompleteFinishData([
    { finish: 1, finishStatus: "finished" },
    { finish: 2, finishStatus: "finished" },
    { finish: null, finishStatus: "unknown" }
  ]), false);
});

const activeStart = html.indexOf("function getActivePredictionRows(");
const activeEnd = html.indexOf("function getFinishedPredictionRows(", activeStart);
assert.ok(activeStart >= 0 && activeEnd > activeStart, "active prediction helper exists");
const activeContext = {};
vm.runInNewContext(html.slice(activeStart, activeEnd), activeContext);

test("withdrawn horses are removed and remaining prediction ranks are compacted", () => {
  const rows = activeContext.getActivePredictionRows([
    { name: "取消馬", finishStatus: "withdrawn", predictedRank: 1 },
    { name: "出走馬A", finishStatus: "finished", predictedRank: 2 },
    { name: "競走中止馬", finishStatus: "non-finisher", predictedRank: 3 },
    { name: "出走馬B", finishStatus: "finished", predictedRank: 4 }
  ]);
  assert.deepEqual(rows.map(h => [h.name, h.predictedRank]), [
    ["出走馬A", 1], ["競走中止馬", 2], ["出走馬B", 3]
  ]);
});

test("explicit withdrawals and non-finishers both allow complete race-status validation", () => {
  assert.equal(completenessContext.hasCompleteFinishData([
    { finish: 1, finishStatus: "finished" },
    { finish: 2, finishStatus: "finished" },
    { finish: null, finishStatus: "withdrawn" },
    { finish: null, finishStatus: "non-finisher" }
  ]), true);
});

test("withdrawn starters are excluded from payout ranking and displayed prediction rows", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes("buildPairReturnSummary(activePredictionRows)"));
  assert.ok(html.includes("activePredictionRows.map(h=>{const detail="));
  assert.ok(html.includes("savePredictionSnapshot(activePredictionRows)"));
});

test("validation history separates starter count from classified finishers", () => {
  const { context, getHistory } = makeContext();
  const starters = [
    { name: "勝ち馬", number: 2, predictedRank: 1, finish: 1, finishStatus: "finished", score: 8 },
    { name: "競走中止馬", number: 3, predictedRank: 2, finish: null, finishStatus: "non-finisher", score: 7 },
    { name: "2着馬", number: 4, predictedRank: 3, finish: 2, finishStatus: "finished", score: 6 }
  ];
  const finishers = starters.filter(h => Number(h.finish) > 0);
  context.saveRaceHistoryAndRender(starters, finishers);
  const record = getHistory()[0];
  assert.equal(record.count, 3);
  assert.equal(record.finishedCount, 2);
  assert.equal(record.horseDetails.length, 3);
});

test("trifecta result matching uses active starters after withdrawal rank compaction", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes('paybackTop3.map((num,i)=>{const h=activePredictionRows.find(x=>Number(x.number)===num);'));
  assert.ok(!html.includes('paybackTop3.map((num,i)=>{const h=predictionRows.find(x=>Number(x.number)===num);'));
});
