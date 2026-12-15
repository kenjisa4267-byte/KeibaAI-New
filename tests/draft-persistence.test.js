"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const html = fs.readFileSync("index.html", "utf8");
const start = html.indexOf("function saveDraft()");
const end = html.indexOf("function removeHorse(", start);
assert.ok(start >= 0 && end > start, "draft persistence helpers exist");
const source = html.slice(start, end);

function createContext(store) {
  const elements = {
    place: { value: "" },
    race: { value: "" },
    raceDate: { value: "" },
    list: { innerHTML: "" }
  };
  const context = {
    localStorage: {
      getItem: key => store.has(key) ? store.get(key) : null,
      setItem: (key, value) => store.set(key, value)
    },
    document: { getElementById: id => elements[id] || null },
    horses: [],
    raceType: "JRA",
    raceContext: null,
    setType: type => { context.raceType = type; },
    escapeHTML: value => String(value),
    showHorses: () => {
      elements.list.innerHTML = context.horses.map(h => h.name).join(",");
      context.saveDraft();
    },
    elements
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  return context;
}

test("draft and horse list survive a fresh app context using the same localStorage", () => {
  const store = new Map();
  const first = createContext(store);
  first.horses = [{ name: "テスト馬", ability: 7, course: 6, jockey: 8 }];
  first.raceType = "地方";
  first.raceContext = { distance: "1600", weather: "晴" };
  first.elements.place.value = "大井";
  first.elements.race.value = "8";
  first.elements.raceDate.value = "20261118";
  first.saveDraft();

  const reloaded = createContext(store);
  reloaded.restoreDraft();

  assert.equal(reloaded.horses.length, 1);
  assert.equal(reloaded.horses[0].name, "テスト馬");
  assert.equal(reloaded.raceType, "地方");
  assert.equal(reloaded.elements.place.value, "大井");
  assert.equal(reloaded.elements.race.value, "8");
  assert.equal(reloaded.elements.raceDate.value, "20261118");
  assert.deepEqual(JSON.parse(JSON.stringify(reloaded.raceContext)), { distance: "1600", weather: "晴" });
});

test("draft restore rejects malformed horse data without overwriting stored draft", () => {
  const raw = JSON.stringify({ raceType: "地方", place: "大井", race: "8", raceDate: "20261118", horses: [{ name: "", ability: 99 }] });
  const store = new Map([["keibaAI.draft.v1", raw]]);
  const context = createContext(store);
  context.restoreDraft();
  assert.equal(context.horses.length, 0);
  assert.equal(store.get("keibaAI.draft.v1"), raw);
});
