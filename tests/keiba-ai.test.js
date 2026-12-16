"use strict";
const testRunner = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "keiba-ai-v2.js"), "utf8");
const context = { window: {} };
vm.runInNewContext(source, context);
const ai = context.window.KeibaAI;

testRunner("model uses the requested six weights summing to 100 percent", () => {
  assert.deepEqual({ ...ai.weights }, {
    overall: 0.25, venue: 0.05, distance: 0.20,
    jockey: 0.25, course: 0.15, popularity: 0.10
  });
  assert.equal(Object.values(ai.weights).reduce((a, b) => a + b, 0), 1);
});

testRunner("NAR best-time parser converts minute-second strings and rejects result-time formats", () => {
  assert.equal(ai.parseBestTime("1:28.0"), 88);
  assert.equal(ai.parseBestTime("良1:28.3"), 88.3);
  assert.equal(ai.parseBestTime("稍2:03.5"), 123.5);
  assert.equal(ai.parseBestTime("重1:28.1"), 88.1);
  assert.equal(ai.parseBestTime("不良1:28.2"), 88.2);
  assert.equal(ai.parseBestTime("0:59.9"), 59.9);
  assert.equal(ai.parseBestTime("12:00.0"), 720);
  assert.equal(ai.parseBestTime(""), null);
  assert.equal(ai.parseBestTime("2397"), null);
  assert.equal(ai.parseBestTime("1:60.0"), null);
  assert.equal(ai.parseBestTime("1:28.0秒"), null);
});
testRunner("popularity rank is converted by field size and invalid ranks are neutral", () => {
  assert.equal(ai.popularityScore(1, 10), 10);
  assert.equal(ai.popularityScore(10, 10), 1);
  assert.equal(ai.popularityScore(5, 10), 6);
  assert.equal(ai.popularityScore(11, 10), null);
  assert.equal(ai.popularityScore(1, 1), null);
});

testRunner("popularity at ten percent has a maximum full-range contribution of 0.90 points", () => {
  const field = Array.from({ length: 10 }, (_, i) => ({
    name: "Horse " + i, ability: 7, course: 7, jockey: 7, popularityRank: i + 1
  }));
  const rows = ai.predict(field);
  const favorite = rows.find(x => x.name === "Horse 0");
  const outsider = rows.find(x => x.name === "Horse 9");
  assert.equal(favorite.breakdown["人気度"].score, 10);
  assert.equal(outsider.breakdown["人気度"].score, 1);
  const neutralRows = ai.predict(field.map(h => ({ ...h, popularityRank: null })));
  const neutral = neutralRows.find(x => x.name === "Horse 0");
  assert.ok(Math.abs(favorite.score - neutral.score) <= 0.45);
  assert.ok(Math.abs(favorite.score - outsider.score) <= 0.90);
});
testRunner("NAR CSV course factor stays neutral instead of duplicating venue and distance records", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes("const courseRecord={score:5.5,known:false};"));
  assert.ok(html.includes("course:courseRecord.score"));
  assert.ok(!html.includes("const courseRecord=weightedRecord(venue,distance);"));
});
testRunner("course factor uses explicit manual/course data when provided, otherwise neutral fallback", () => {
  const rows = ai.predict([
    { name: "CSV馬A", ability: 6, course: 5.5, jockey: 6,
      performance: { venue: ai.parseRecord("4-2-1-3"), distance: ai.parseRecord("3-1-1-2") } },
    { name: "手入力馬B", ability: 6, course: 8, jockey: 6 }
  ]);
  const csvHorse = rows.find(x => x.name === "CSV馬A");
  const manualHorse = rows.find(x => x.name === "手入力馬B");
  assert.equal(csvHorse.breakdown["距離・コース適性"].score, 5.5);
  assert.equal(csvHorse.breakdown["距離・コース適性"].available, false);
  assert.equal(manualHorse.breakdown["距離・コース適性"].score, 8);
});
testRunner("NAR left/right records and best-time evidence are retained without changing score weights", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes('const leftTurn=recordScore(field(h,"ダート左成績",26));'));
  assert.ok(html.includes('const rightTurn=recordScore(field(h,"ダート右成績",27));'));
  assert.ok(html.includes('const bestTime=String(field(h,"最高タイム",30)||"").trim();'));
  assert.ok(html.includes('const goodTrackBestTime=String(field(h,"最高タイム良馬場",31)||"").trim();'));
  assert.ok(html.includes("leftTurn:leftTurn.stats"));
  assert.ok(html.includes("rightTurn:rightTurn.stats"));
  assert.ok(html.includes("bestTime,"));
  assert.ok(html.includes("goodTrackBestTime"));
  assert.deepEqual({ ...ai.weights }, {
    overall: 0.25, venue: 0.05, distance: 0.20,
    jockey: 0.25, course: 0.15, popularity: 0.10
  });
});
testRunner("course aptitude and popularity appear in the explanation breakdown", () => {
  const rows = ai.predict([
    { name: "A", ability: 7, course: 8, jockey: 6, popularityRank: 1 },
    { name: "B", ability: 6, course: 7, jockey: 6, popularityRank: 2 }
  ]);
  assert.ok(rows[0].breakdown["距離・コース適性"]);
  assert.equal(rows[0].breakdown["人気度"].weight, 0.10);
  assert.equal(rows[0].breakdown["距離・コース適性"].weight, 0.15);
});

testRunner("app passes imported and manually entered popularity ranks to the scoring engine", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes('id="popularityRank"'));
  assert.ok(html.includes('popularityRank:h.popularityRank'));
  assert.ok(html.includes('field(h,"人気")'));
});

testRunner("completed result rows cannot leak final popularity into pre-race scoring", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes('const importedPopularity=finishRaw?"":String(field(h,"人気")||"").normalize("NFKC");'));
  assert.ok(html.includes("popularityRank:importedPopularityRank"));
});

testRunner("backup restore validates draft horse ratings and limits file size", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes("function isValidHorseDraft(h)"));
  assert.ok(html.includes("!draft.horses.every(isValidHorseDraft)"));
  assert.ok(html.includes("file.size>5*1024*1024"));
  assert.ok(html.includes("Number(h[key])<1||Number(h[key])>10"));
});
testRunner("backup restore rolls back stored values if a write fails", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes("keys.forEach(key=>{previous[key]=localStorage.getItem(key);})"));
  assert.ok(html.includes("catch(writeError)"));
  assert.ok(html.includes("localStorage.removeItem(key)"));
});

testRunner("date-less manual prediction snapshots do not share an overwrite key", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes("const key=[place,date||savedAt,raceNo].join(\"|\");"));
  assert.ok(html.includes("const key = [place, date || savedAt, raceNo].join(\"|\");"));
});
testRunner("prediction history export includes the new model factors", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes('"距離・コース適性","人気度"'));
  assert.ok(html.includes('h.breakdown["距離・コース適性"]?.score??""'));
  assert.ok(html.includes('h.breakdown["人気度"]?.score??""'));
});

testRunner("top-three coverage uses the actual number of starters in short fields", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const start = html.indexOf("function renderRaceHistory(history)");
  const end = html.indexOf("function exportRaceHistory()", start);
  assert.ok(start >= 0 && end > start, "race-history renderer exists");
  const context = { escapeHTML: value => String(value) };
  vm.runInNewContext(html.slice(start, end), context);
  const rendered = context.renderRaceHistory([
    { count: 2, top3Hits: 2, winnerHit: true, rankError: 0 },
    { count: 3, top3Hits: 2, winnerHit: false, rankError: 1 }
  ]);
  assert.ok(rendered.includes("80.0%"), "four covered horses out of five eligible top-three slots equals 80 percent");
});


testRunner("trifecta-only results are saved as partial validation without contaminating full-field rank error", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes('saveRaceHistoryAndRender(activePredictionRows, actualRows, "horselist_full")'));
  assert.ok(html.includes('}), paybackActualRows, "payback_trifecta")'));
  assert.ok(html.includes('new Set(paybackTop3).size===3'));
  assert.ok(html.includes('x.resultSource==="payback_trifecta"?"3連単のみ":"全頭"'));
  assert.ok(html.includes('x.resultSource==="payback_trifecta"?"—":Number(x.rankError).toFixed(2)'));
  assert.ok(html.includes('x.resultSource==="payback_trifecta"?"":x.rankError'));
  const start = html.indexOf("function renderRaceHistory(history)");
  const end = html.indexOf("function exportRaceHistory()", start);
  assert.ok(start >= 0 && end > start);
  const context = { escapeHTML: value => String(value) };
  vm.runInNewContext(html.slice(start, end), context);
  const rendered = context.renderRaceHistory([
    { label:"全頭結果", count:10, finishedCount:10, actualTop3Count:3, top3Hits:1, winnerHit:false, rankError:2.5, resultSource:"horselist_full" },
    { label:"払戻3連単", count:10, finishedCount:3, actualTop3Count:3, top3Hits:2, winnerHit:true, rankError:1.0, resultSource:"payback_trifecta" }
  ]);
  assert.ok(rendered.includes("全頭着順確定レースの平均順位誤差：2.50順位"));
  assert.ok(rendered.includes("3連単のみ"));
  assert.ok(rendered.includes("全頭"));
});
