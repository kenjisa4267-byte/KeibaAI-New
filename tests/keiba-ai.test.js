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
  assert.ok(html.includes("canonicalRaceHistoryKey([place,date||savedAt,raceNo].join(\"|\"))"));
  assert.ok(html.includes("canonicalRaceHistoryKey([place, date || savedAt, raceNo].join(\"|\"))"));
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

testRunner("cancelled batch dry-runs count simulated races as completed, not unprocessed", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes("const completed=dryRun?simulated:saved;"));
  assert.ok(html.includes("const unprocessed=Math.max(0,available.length-completed-skipped);"));
});


testRunner("tied popularity ranks are accepted and course scoring uses race direction", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes("popularityRanks.some(rank=>rank===1)"));
  assert.ok(html.includes("popularity.some(rank=>rank===1)"));
  assert.ok(html.includes('const raceSurface=String(field(selectedRace,"芝ダート区分",22)||"").normalize("NFKC").trim();'));
  assert.ok(html.includes('const courseRecord=/ダート/.test(raceSurface)?'));
  assert.ok(html.includes('const raceSurface=String(field(race,"芝ダート区分")||"").normalize("NFKC").trim();'));
  assert.ok(html.includes("course:courseRecord.score"));
  assert.ok(html.includes("courseDataAvailable:courseRecord.known"));
});


testRunner("course performance changes the weighted prediction score using reliability-adjusted records", () => {
  const base = [
    { name: "A", ability: 7, jockey: 7, popularityRank: 1,
      performance: { course: { starts: 20, wins: 12, seconds: 4, thirds: 2, fourths: 2, rawScore: 9.1 } } },
    { name: "B", ability: 7, jockey: 7, popularityRank: 1,
      performance: { course: { starts: 20, wins: 1, seconds: 2, thirds: 3, fourths: 14, rawScore: 4.7 } } }
  ];
  const rows = ai.predict(base);
  const a = rows.find(h => h.name === "A");
  const b = rows.find(h => h.name === "B");
  assert.ok(a.breakdown["距離・コース適性"].available);
  assert.ok(b.breakdown["距離・コース適性"].available);
  assert.ok(a.breakdown["距離・コース適性"].score > b.breakdown["距離・コース適性"].score);
  assert.ok(a.score > b.score);
});

testRunner("tied popularity ranks remain usable by the scoring engine", () => {
  const rows = ai.predict([
    { name: "A", ability: 7, jockey: 7, popularityRank: 1 },
    { name: "B", ability: 7, jockey: 7, popularityRank: 2 },
    { name: "C", ability: 7, jockey: 7, popularityRank: 2 },
    { name: "D", ability: 7, jockey: 7, popularityRank: 4 }
  ]);
  assert.equal(rows.find(h => h.name === "A").breakdown["人気度"].available, true);
  assert.equal(rows.find(h => h.name === "B").breakdown["人気度"].score, rows.find(h => h.name === "C").breakdown["人気度"].score);
  assert.equal(rows.find(h => h.name === "D").breakdown["人気度"].score, 1);
});

testRunner("result validation uses the saved pre-race prediction and does not overwrite it", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const start = html.indexOf("async function batchValidateCSVs()");
  const end = html.indexOf("function addHorse()", start);
  assert.ok(start >= 0 && end > start, "batch validator exists");
  const validator = html.slice(start, end);
  assert.ok(validator.includes('const savedSnapshot=savedPredictions.find(item=>canonicalRaceHistoryKey(item?.key)===raceKey);'));
  assert.ok(validator.includes('const active=getActivePredictionRows(savedRows.slice().sort((a,b)=>Number(a.predictedRank)-Number(b.predictedRank)));'));
  assert.ok(validator.includes('const predictionSaved=!!savedSnapshot;'));
  assert.ok(!validator.includes('savePredictionSnapshot(active)'));
  assert.ok(!validator.includes('window.KeibaAI.predict(horsesForRace'));
});

testRunner("result validation removes post-prediction withdrawals and compacts saved ranks", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const start = html.indexOf("async function batchValidateCSVs()");
  const end = html.indexOf("function addHorse()", start);
  const validator = html.slice(start, end);
  assert.ok(validator.includes("const active=getActivePredictionRows(savedRows.slice().sort((a,b)=>Number(a.predictedRank)-Number(b.predictedRank)));"));
});

testRunner("race-history keys normalize zero-padded race numbers across prediction and result validation", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const start = html.indexOf("function canonicalRaceHistoryKey(");
  const end = html.indexOf("function savePredictionSnapshot(", start);
  assert.ok(start >= 0 && end > start, "canonical race-key helper exists");
  const context = {};
  vm.runInNewContext(html.slice(start, end), context);
  assert.equal(context.canonicalRaceHistoryKey("水沢|20261101|03"), "水沢|20261101|3");
  assert.equal(context.canonicalRaceHistoryKey("地方|水沢|2026/11/01|００３"), "水沢|20261101|3");
  assert.ok(html.includes("canonicalRaceHistoryKey(item?.key)===raceKey"));
  assert.ok(html.includes("canonicalRaceHistoryKey(x.key)===key"));
});


testRunner("saved prediction result is restored only when its race and horse fingerprint still matches", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const start = html.indexOf("function getResultFingerprint()");
  const end = html.indexOf("function removeHorse(", start);
  assert.ok(start >= 0 && end > start, "result snapshot functions exist");
  const values = new Map();
  const result = { innerHTML: "<p>予想順位</p>", textContent: "" };
  const elements = {
    place: { value: "名古屋" },
    race: { value: "10" },
    raceDate: { value: "20261230" },
    result
  };
  const context = {
    raceType: "地方",
    raceContext: { place: "名古屋", race: "10", date: "20261230" },
    horses: [{ name: "馬A", number: 1, ability: 8, course: 7, jockey: 8 }],
    KEIBA_RESULT_SNAPSHOT_KEY: "keibaAI.resultSnapshot.v1",
    document: { getElementById: id => elements[id] || null },
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key)
    }
  };
  vm.runInNewContext(html.slice(start, end), context);
  assert.equal(context.savePredictionResultSnapshot(), true);
  result.innerHTML = "";
  assert.equal(context.restorePredictionResultSnapshot(), true);
  assert.equal(result.innerHTML, "<p>予想順位</p>");
  context.horses[0].name = "別の馬";
  result.innerHTML = "古い予想";
  assert.equal(context.restorePredictionResultSnapshot(), false, "changed horse data must reject the stale result");
  assert.equal(result.innerHTML, "古い予想", "a stale snapshot must not overwrite the current screen");
  context.invalidatePredictionResult("再予想してください");
  assert.equal(values.has("keibaAI.resultSnapshot.v1"), false, "invalidating a result removes its saved snapshot");
  assert.equal(result.textContent, "再予想してください");
});


testRunner("backup history merge keeps newest record per key and caps history at 100", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const start = html.indexOf("function sortBackupHistory(");
  const end = html.indexOf("function mergeBackupDraft(", start);
  assert.ok(start >= 0 && end > start, "backup history helpers exist");
  const context = {};
  vm.runInNewContext(html.slice(start, end), context);
  const current = [
    { key: "race-a", savedAt: "2026-12-01T00:00:00Z", value: "old" },
    { key: "race-b", savedAt: "2026-12-02T00:00:00Z", value: "keep" }
  ];
  const incoming = [
    { key: "race-a", savedAt: "2026-12-03T00:00:00Z", value: "new" },
    { key: "race-c", savedAt: "2026-12-04T00:00:00Z", value: "added" }
  ];
  const merged = context.mergeBackupHistory(current, incoming);
  assert.equal(merged.length, 3);
  assert.equal(merged.find(x => x.key === "race-a").value, "new");
  assert.equal(merged.find(x => x.key === "race-b").value, "keep");
  assert.equal(merged.find(x => x.key === "race-c").value, "added");
  assert.equal(context.mergeBackupHistory([], Array.from({length: 130}, (_, i) => ({
    key: "race-" + i, savedAt: new Date(2026, 0, i + 1).toISOString()
  }))).length, 100);
});

testRunner("backup draft merge protects current data from older or unparseable backups", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const start = html.indexOf("function mergeBackupDraft(");
  const end = html.indexOf("function normalizeBackupPayload(", start);
  assert.ok(start >= 0 && end > start, "draft merge helper exists");
  const context = {};
  vm.runInNewContext(html.slice(start, end), context);
  const current = { updatedAt: "2026-12-30T10:00:00Z", marker: "current" };
  const older = { updatedAt: "2026-12-29T10:00:00Z", marker: "older" };
  const newer = { updatedAt: "2026-12-31T10:00:00Z", marker: "newer" };
  assert.equal(context.mergeBackupDraft(current, older), current);
  assert.equal(context.mergeBackupDraft(current, newer), newer);
  assert.equal(context.mergeBackupDraft(current, { marker: "bad-date" }), current);
  assert.equal(context.mergeBackupDraft(current, null), current);
});

testRunner("backup payload rejects malformed records and preserves valid prediction and validation data", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const start = html.indexOf("function sortBackupHistory(");
  const end = html.indexOf("function importAppBackup(", start);
  assert.ok(start >= 0 && end > start, "backup validation helpers exist");
  const context = {};
  vm.runInNewContext(html.slice(start, end), context);
  const valid = {
    format: "KEIBA_AI_BACKUP", version: 1,
    draft: { horses: [{ name: "馬A", ability: 7 }], raceType: "地方", updatedAt: "2026-12-30T10:00:00Z" },
    predictions: [{ key: "race-a", label: "地方 名古屋 1R", savedAt: "2026-12-30T09:00:00Z", horses: [{ name: "馬A", predictedRank: 1 }] }],
    validations: [{ key: "race-a", label: "地方 名古屋 1R", savedAt: "2026-12-30T11:00:00Z", winnerHit: true, top3Hits: 1, rankError: 0, horseDetails: [{ name: "馬A", actualFinish: 1 }] }]
  };
  const normalized = context.normalizeBackupPayload(valid);
  assert.equal(normalized.predictions.length, 1);
  assert.equal(normalized.validations.length, 1);
  assert.equal(normalized.draft.horses[0].name, "馬A");
  assert.throws(() => context.normalizeBackupPayload({ ...valid, predictions: [{ ...valid.predictions[0], horses: [{ name: "" }] }] }));
  assert.throws(() => context.normalizeBackupPayload({ ...valid, draft: { horses: [{ name: "馬A", ability: 11 }] } }));
});


testRunner("backup history merge canonicalizes legacy padded race keys before deduplication", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const start = html.indexOf("function sortBackupHistory(");
  const end = html.indexOf("function mergeBackupDraft(", start);
  const keyStart = html.indexOf("function canonicalRaceHistoryKey(");
  const keyEnd = html.indexOf("function savePredictionSnapshot(", keyStart);
  assert.ok(start >= 0 && end > start && keyStart >= 0 && keyEnd > keyStart);
  const context = {};
  vm.runInNewContext(html.slice(start, end) + html.slice(keyStart, keyEnd), context);
  const merged = context.mergeBackupHistory(
    [{ key: "水沢|20261101|03", savedAt: "2026-11-01T01:00:00Z", marker: "legacy" }],
    [{ key: "水沢|20261101|3", savedAt: "2026-11-01T02:00:00Z", marker: "canonical" }]
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].key, "水沢|20261101|3");
  assert.equal(merged[0].marker, "canonical");
});
