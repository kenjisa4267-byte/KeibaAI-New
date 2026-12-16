"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const html = fs.readFileSync("index.html", "utf8");
const start = html.indexOf("function sortBackupHistory(");
const end = html.indexOf("const KEIBA_PREDICTION_KEY", start);
assert.ok(start >= 0 && end > start, "backup helpers exist");
const source = html.slice(start, end);

function validPayload(overrides = {}) {
  const horse = { name: "テスト馬", ability: 6, course: 5, jockey: 7, score: 6.2, predictedRank: 1 };
  return {
    format: "KEIBA_AI_BACKUP",
    version: 1,
    exportedAt: "2026-12-16T00:00:00.000Z",
    draft: { raceType: "地方", place: "金沢", race: "10", raceDate: "20260707", horses: [horse] },
    predictions: [{ key: "金沢|20260707|10", label: "地方 金沢 10R", savedAt: "2026-12-16T00:00:00.000Z", horses: [horse] }],
    validations: [],
    ...overrides
  };
}

test("backup payload accepts valid app data and rejects unsupported or malformed data", () => {
  const context = {};
  vm.createContext(context);
  vm.runInContext(source, context);
  const normalized = context.normalizeBackupPayload(validPayload());
  assert.equal(normalized.predictions.length, 1);
  assert.equal(normalized.draft.horses[0].name, "テスト馬");
  assert.throws(() => context.normalizeBackupPayload({ ...validPayload(), version: 99 }), /対応バックアップ/);
  assert.throws(() => context.normalizeBackupPayload(validPayload({ predictions: [{ key: "x" }] })), /予想履歴/);
  assert.throws(() => context.normalizeBackupPayload(validPayload({ draft: { raceType: "BAN-EI", horses: [] } })), /競馬区分/);
});

test("backup history merge deduplicates by key, keeps newest record and caps at 100", () => {
  const context = {};
  vm.createContext(context);
  vm.runInContext(source, context);
  const current = [{ key: "same", savedAt: "2026-01-01T00:00:00Z", label: "old" }];
  const incoming = [
    { key: "same", savedAt: "2026-02-01T00:00:00Z", label: "new" },
    ...Array.from({ length: 99 }, (_, i) => ({ key: "k" + i, savedAt: "2026-03-" + String((i % 28) + 1).padStart(2, "0") + "T00:00:00Z", label: "race" + i }))
  ];
  const merged = context.mergeBackupHistory(current, incoming);
  assert.equal(merged.length, 100);
  assert.equal(merged.some(item => item.key === "same" && item.label === "new"), true);
  assert.equal(merged.some(item => item.key === "same" && item.label === "old"), false);
});

test("backup restore rolls back existing localStorage values when a write fails", () => {
  const store = new Map([
    ["keibaAI.predictionHistory.v1", JSON.stringify([{ key: "old-p", savedAt: "2026-01-01T00:00:00Z" }])],
    ["keibaAI.raceHistory.v1", JSON.stringify([{ key: "old-v", savedAt: "2026-01-01T00:00:00Z" }])],
    ["keibaAI.draft.v1", JSON.stringify({ place: "旧", horses: [] })]
  ]);
  const before = new Map(store);
  const elements = { backupFile: { files: [{ size: 100, name: "backup.json" }] } };
  let writes = 0;
  let alertMessage = "";
  const payload = validPayload();
  class Reader {
    readAsText() { this.onload(); }
    get result() { return JSON.stringify(payload); }
  }
  const context = {
    document: { getElementById: id => elements[id] || null },
    FileReader: Reader,
    JSON,
    Date,
    Map,
    Array,
    Number,
    String,
    Error,
    confirm: () => true,
    alert: message => { alertMessage = String(message); },
    localStorage: {
      getItem: key => store.has(key) ? store.get(key) : null,
      setItem: (key, value) => {
        writes++;
        if (writes === 2) throw new Error("quota");
        store.set(key, value);
      },
      removeItem: key => store.delete(key)
    },
    restoreDraft: () => {},
    renderPredictionHistory: () => {},
    location: { reload: () => assert.fail("must not reload after failed restore") },
    console
  };
  vm.createContext(context);
  vm.runInContext(source + "\n" + html.slice(html.indexOf("function importAppBackup(){"), html.indexOf("const KEIBA_PREDICTION_KEY")), context);
  context.importAppBackup();
  for (const [key, value] of before) assert.equal(store.get(key), value, key + " restored after failure");
  assert.match(alertMessage, /復元できませんでした/);
});

test("backup draft merge preserves newer local work and restores newer backup drafts", () => {
  const context = {};
  vm.createContext(context);
  vm.runInContext(source, context);
  const current = { place: "大井", race: "8", updatedAt: "2026-12-16T10:00:00.000Z", horses: [] };
  const older = { place: "川崎", race: "1", updatedAt: "2026-12-15T10:00:00.000Z", horses: [] };
  const newer = { place: "船橋", race: "9", updatedAt: "2026-12-17T10:00:00.000Z", horses: [] };
  assert.equal(context.mergeBackupDraft(current, older).place, "大井", "older backup must not overwrite newer local draft");
  assert.equal(context.mergeBackupDraft(current, newer).place, "船橋", "newer backup draft should be restored");
  assert.equal(context.mergeBackupDraft(null, older).place, "川崎", "backup draft should restore when no local draft exists");
  assert.equal(context.mergeBackupDraft({ place: "旧形式", horses: [] }, newer).place, "旧形式", "legacy local draft without timestamp is preserved safely");
});

test("backup import keeps a newer in-progress local race when the selected backup is older", () => {
  const store = new Map([
    ["keibaAI.predictionHistory.v1", "[]"],
    ["keibaAI.raceHistory.v1", "[]"],
    ["keibaAI.draft.v1", JSON.stringify({ raceType: "地方", place: "大井", race: "8", raceDate: "20261216", updatedAt: "2026-12-16T10:00:00.000Z", horses: [{ name: "入力中の馬" }] })]
  ]);
  const payload = validPayload({
    draft: { raceType: "地方", place: "川崎", race: "1", raceDate: "20261215", updatedAt: "2026-12-15T10:00:00.000Z", horses: [{ name: "古いバックアップ馬" }] }
  });
  class Reader {
    readAsText() { this.onload(); }
    get result() { return JSON.stringify(payload); }
  }
  const context = {
    document: { getElementById: id => id === "backupFile" ? { files: [{ size: 100 }] } : null },
    FileReader: Reader, JSON, Date, Map, Array, Number, String, Error,
    confirm: () => true, alert: () => {},
    localStorage: {
      getItem: key => store.has(key) ? store.get(key) : null,
      setItem: (key, value) => store.set(key, value),
      removeItem: key => store.delete(key)
    },
    restoreDraft: () => {}, renderPredictionHistory: () => {},
    location: { reload: () => {} }, console
  };
  vm.createContext(context);
  vm.runInContext(source + "\\n" + html.slice(html.indexOf("function importAppBackup(){"), html.indexOf("const KEIBA_PREDICTION_KEY")), context);
  context.importAppBackup();
  const restored = JSON.parse(store.get("keibaAI.draft.v1"));
  assert.equal(restored.place, "大井");
  assert.equal(restored.horses[0].name, "入力中の馬");
});
