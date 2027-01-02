"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

function makeContext(races) {
  const elements = {
    raceFile: { files: [{ name: "racelist.csv" }] },
    raceSelector: { innerHTML: "", disabled: true, value: "" },
    place: { value: "" },
    race: { value: "" },
    raceDate: { value: "" }
  };
  const context = {
    document: { getElementById: id => elements[id] },
    window: {
      KeibaCSV: { importFiles: async () => ({ races }) },
      keibaRaceChoices: undefined
    },
    escapeHTML: value => String(value).replace(/[&<>"']/g, ch => ({
      "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
    }[ch])),
    setType: type => { context.raceType = type; },
    invalidatePredictionResult: message => { context.invalidated = message; },
    saveDraft: () => { context.draftSaved = true; },
    racePaybacks: ["old-payback"],
    raceContext: { place: "東京" },
    raceType: "JRA"
  };
  const venueStart = html.indexOf("const LOCAL_FLAT_VENUES=");
  const venueEnd = html.indexOf("async function importCSV()", venueStart);
  const selectorStart = html.indexOf("async function loadRaceChoices()");
  const selectorEnd = html.indexOf("function selectRaceHorseRows(", selectorStart);
  assert.ok(venueStart >= 0 && venueEnd > venueStart);
  assert.ok(selectorStart >= 0 && selectorEnd > selectorStart);
  vm.runInNewContext(html.slice(venueStart, venueEnd), context);
  vm.runInNewContext(html.slice(selectorStart, selectorEnd), context);
  return { context, elements };
}

test("race selector normalizes padded race numbers and deduplicates equivalent date formats", async () => {
  const { context, elements } = makeContext([
    { "競馬場":"水沢", "競走年月日":"2026/11/01", "レース番号":"03" },
    { "競馬場":"水沢", "競走年月日":"20261101", "レース番号":"3" },
    { "競馬場":"水沢", "競走年月日":"20261102", "レース番号":"03" }
  ]);
  await context.loadRaceChoices();
  assert.equal(context.window.keibaRaceChoices.length, 2);
  assert.equal(context.window.keibaRaceChoices[0].date, "20261101");
  assert.equal(context.window.keibaRaceChoices[0].race, "3");
  assert.equal(context.window.keibaRaceChoices[1].date, "20261102");
  assert.equal(elements.raceSelector.disabled, false);
});

test("selected normalized race fills date, venue, and race number", async () => {
  const { context, elements } = makeContext([
    { "競馬場":"水沢", "競走年月日":"2026/11/01", "レース番号":"03" }
  ]);
  await context.loadRaceChoices();
  elements.raceSelector.value = "0";
  context.applyRaceChoice();
  assert.equal(elements.place.value, "水沢");
  assert.equal(elements.race.value, "3");
  assert.equal(elements.raceDate.value, "20261101");
  assert.equal(context.raceType, "地方");
});

test("saved prediction horse matching prioritizes horse number over duplicate names", () => {
  const start = html.indexOf("function findSavedPredictionHorse(");
  const end = html.indexOf("\\n}", start) + 2;
  assert.ok(start >= 0 && end > start, "saved prediction matcher exists");
  const context = {};
  vm.runInNewContext(html.slice(start, end), context);
  const horses = [
    { number: 1, name: "同名馬" },
    { number: 3, name: "同名馬" },
    { number: 4, name: "別の馬" }
  ];
  assert.equal(context.findSavedPredictionHorse({ number: 3, name: "同名馬" }, horses).number, 3);
  assert.equal(context.findSavedPredictionHorse({ number: 8, name: "同名馬" }, horses), null);
  assert.equal(context.findSavedPredictionHorse({ name: "別の馬" }, horses).number, 4);
});

test("batch validation skip-reason counters include missing saved snapshots and mismatches", () => {
  const match = html.match(/const skipReasons=\{([^}]+)\};/);
  assert.ok(match, "batch validation skip counters exist");
  const keys = match[1].split(",").map(part => part.split(":")[0].trim());
  assert.ok(keys.includes("missingSavedPrediction"));
  assert.ok(keys.includes("savedPredictionMismatch"));
});


test("batch prediction clears each race and restores the original draft and screen in dry-run mode", () => {
  const batchStart = html.indexOf("async function importAllNARCSVForVenueDate()");
  const batchEnd = html.indexOf("async function batchValidateCSVs()", batchStart);
  assert.ok(batchStart >= 0 && batchEnd > batchStart, "batch import function exists");
  const batch = html.slice(batchStart, batchEnd);
  assert.ok(batch.includes("horses=[];"), "each race starts with an empty horse list");
  assert.ok(batch.includes("raceContext=null;"), "each race clears stale race context");
  assert.ok(batch.includes("await importNARCSV();"), "each race is imported before prediction");
  assert.ok(batch.includes("const predictionSaved=predict();"), "prediction runs after successful import");
  assert.ok(batch.includes("window.alert=originalAlert;"), "temporary alert suppression is always reverted");
  assert.ok(batch.includes("horses=originalHorses;"), "dry-run restores the original horse list");
  assert.ok(batch.includes("localStorage.setItem(\"keibaAI.draft.v1\",originalDraft);"), "dry-run restores the original draft");
  assert.ok(batch.includes("localStorage.removeItem(\"keibaAI.draft.v1\");"), "dry-run restores an originally absent draft");
  assert.ok(batch.includes("最大20レース"), "batch import has a race-count safety limit");
});

test("batch prediction refuses ambiguous or conflicting horse identities before running", () => {
  const batchStart = html.indexOf("async function importAllNARCSVForVenueDate()");
  const batchEnd = html.indexOf("async function batchValidateCSVs()", batchStart);
  const batch = html.slice(batchStart, batchEnd);
  assert.ok(batch.includes("hasRaceHorseIdentityMismatch("), "conflicting horse numbers and names are checked");
  assert.ok(batch.includes("mergeRaceHorseRows("), "starter and result rows are merged before accepting a race");
  assert.ok(batch.includes("conflictRaceKeys.has("), "CSV row conflicts exclude affected races");
});


test("selecting a different race invalidates stale prediction state and saves the new draft", async () => {
  const { context, elements } = makeContext([
    { "競馬場":"水沢", "競走年月日":"2026/11/01", "レース番号":"03" }
  ]);
  await context.loadRaceChoices();
  elements.raceSelector.value = "0";
  context.applyRaceChoice();
  assert.equal(elements.place.value, "水沢");
  assert.equal(elements.race.value, "3");
  assert.equal(elements.raceDate.value, "20261101");
  assert.equal(context.raceContext, null);
  assert.equal(context.racePaybacks.length, 0);
  assert.match(context.invalidated, /レースが変更されました/);
  assert.equal(context.draftSaved, true);
});

test("empty race-selector choice leaves current race context and result untouched", async () => {
  const { context, elements } = makeContext([
    { "競馬場":"水沢", "競走年月日":"2026/11/01", "レース番号":"03" }
  ]);
  await context.loadRaceChoices();
  elements.raceSelector.value = "";
  context.applyRaceChoice();
  assert.deepEqual(context.raceContext, { place: "東京" });
  assert.deepEqual(context.racePaybacks, ["old-payback"]);
  assert.equal(context.invalidated, undefined);
  assert.equal(context.draftSaved, undefined);
});

test("changing racing type invalidates stale prediction and clears race-specific data", () => {
  const elements = {
    type: { textContent: "" },
    jra: { classList: { toggle: () => {} } },
    local: { classList: { toggle: () => {} } },
    place: { value: "東京" },
    race: { value: "11" },
    raceDate: { value: "20261230" }
  };
  const context = {
    document: { getElementById: id => elements[id] },
    raceType: "JRA",
    racePaybacks: [{ old: true }],
    raceContext: { place: "東京", race: "11" },
    invalidatePredictionResult: message => { context.invalidated = message; },
    saveDraft: () => { context.draftSaved = true; }
  };
  const start = html.indexOf("function setType(type)");
  const end = html.indexOf("const LOCAL_FLAT_VENUES=", start);
  assert.ok(start >= 0 && end > start);
  vm.runInNewContext(html.slice(start, end), context);
  context.changeRaceType("地方");
  assert.equal(context.raceType, "地方");
  assert.equal(context.racePaybacks.length, 0);
  assert.equal(context.raceContext, null);
  assert.match(context.invalidated, /競馬の種類が変更/);
  assert.equal(context.draftSaved, true);
  context.invalidated = undefined;
  context.draftSaved = false;
  context.changeRaceType("地方");
  assert.equal(context.invalidated, undefined, "selecting the already active type must not invalidate data");
});

test("CSV import preserves the current race until a valid target race and starters are confirmed", () => {
  const start = html.indexOf("async function importNARCSV()");
  const end = html.indexOf("async function importAllNARCSVForVenueDate()", start);
  assert.ok(start >= 0 && end > start);
  const importer = html.slice(start, end);
  const header = importer.slice(0, importer.indexOf("try{"));
  assert.equal(header.includes("racePaybacks=[];"), false, "invalid input must not clear current paybacks");
  assert.equal(header.includes("raceContext=null;"), false, "invalid input must not clear current race context");
  const startersCheck = importer.indexOf("if(!selectedHorses.length)");
  const invalidation = importer.indexOf("invalidatePredictionResult(\"CSVデータを取り込みました。");
  const contextAssign = importer.indexOf("raceContext={place:placeKey");
  const typeChange = importer.indexOf("setType(selectedVenueType)");
  const paybackAssign = importer.indexOf("racePaybacks=matchingPaybacks");
  assert.ok(startersCheck >= 0 && invalidation > startersCheck, "old result is invalidated only after starter rows exist");
  assert.ok(contextAssign > invalidation, "new race context is assigned after stale result invalidation");
  assert.ok(typeChange > invalidation, "racing type changes only after starter rows are confirmed");
  assert.ok(paybackAssign > invalidation, "new paybacks are assigned after stale state is invalidated");
  assert.ok(importer.indexOf("racePaybacks=[];") < invalidation, "old paybacks are cleared before new paybacks are assigned");
});


test("manual CSV horse import invalidates the previous prediction when horses are added", () => {
  const start = html.indexOf("async function importCSV()");
  const end = html.indexOf("async function loadRaceChoices()", start);
  assert.ok(start >= 0 && end > start);
  const importer = html.slice(start, end);
  const invalidate = importer.indexOf("if(count)invalidatePredictionResult(");
  const render = importer.indexOf("showHorses();");
  assert.ok(invalidate >= 0, "manual CSV import invalidates the old result snapshot");
  assert.ok(render > invalidate, "the updated horse list is rendered and saved after invalidation");
});


test("saved prediction result is restored only when the current race and horses match its fingerprint", () => {
  const start = html.indexOf("const KEIBA_RESULT_SNAPSHOT_KEY");
  const end = html.indexOf("function removeHorse(", start);
  assert.ok(start >= 0 && end > start);
  const storage = new Map();
  const result = { innerHTML: "", textContent: "" };
  const fields = { place:{value:"名古屋"}, race:{value:"1"}, raceDate:{value:"20261225"} };
  const context = {
    raceType:"地方",
    raceContext:{place:"名古屋",race:"1",date:"20261225"},
    horses:[{name:"馬A",number:1,ability:8,course:7,jockey:8,popularityRank:null,pace:5}],
    document:{getElementById:id=>id==="result"?result:fields[id]},
    localStorage:{
      getItem:key=>storage.get(key)??null,
      setItem:(key,value)=>storage.set(key,value),
      removeItem:key=>storage.delete(key)
    }
  };
  vm.runInNewContext(html.slice(start,end),context);
  const fingerprint=context.getResultFingerprint();
  storage.set("keibaAI.resultSnapshot.v1",JSON.stringify({version:1,fingerprint,html:"<p>保存済み予想</p>"}));
  assert.equal(context.restorePredictionResultSnapshot(),true);
  assert.equal(result.innerHTML,"<p>保存済み予想</p>");
  fields.race.value="2";
  result.innerHTML="現在の画面";
  assert.equal(context.restorePredictionResultSnapshot(),false,"a different race must reject the old result");
  assert.equal(result.innerHTML,"現在の画面","a mismatched snapshot must not replace current content");
});


test("manual CSV import uses the shared quote-aware CSV parser", () => {
  const start = html.indexOf("async function importCSV()");
  const end = html.indexOf("async function loadRaceChoices()", start);
  assert.ok(start >= 0 && end > start);
  const importer = html.slice(start, end);
  assert.ok(importer.includes("window.KeibaCSV.parseCSV(reader.result)"));
  assert.equal(importer.includes('row.split(",")'), false);
});

test("shared CSV parser handles quoted commas and embedded line breaks", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "keiba-csv.js"), "utf8");
  const context = { window: {} };
  vm.runInNewContext(source, context);
  const rows = context.window.KeibaCSV.parseCSV(`馬名,能力,コース,展開,騎手
"馬A,特別",8,7,6,9
"馬B
別名",7,8,6,8`);
  assert.deepEqual(Array.from(rows[1]), ["馬A,特別", "8", "7", "6", "9"]);
  assert.deepEqual(Array.from(rows[2]), ["馬B\n別名", "7", "8", "6", "8"]);
});
