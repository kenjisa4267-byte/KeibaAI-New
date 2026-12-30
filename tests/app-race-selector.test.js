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

test("batch validation skip-reason counters include missing saved snapshots and mismatches", () => {
  const match = html.match(/const skipReasons=\{([^}]+)\};/);
  assert.ok(match, "batch validation skip counters exist");
  const keys = match[1].split(",").map(part => part.split(":")[0].trim());
  assert.ok(keys.includes("missingSavedPrediction"));
  assert.ok(keys.includes("savedPredictionMismatch"));
});
