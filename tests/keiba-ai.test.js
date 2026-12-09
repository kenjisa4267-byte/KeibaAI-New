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
    overall: 0.30, venue: 0.05, distance: 0.20,
    jockey: 0.25, course: 0.15, popularity: 0.05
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

testRunner("popularity at five percent has a maximum full-range contribution of 0.45 points", () => {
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
  assert.ok(Math.abs(favorite.score - neutral.score) <= 0.23);
  assert.ok(Math.abs(favorite.score - outsider.score) <= 0.45);
});
testRunner("course aptitude and popularity appear in the explanation breakdown", () => {
  const rows = ai.predict([
    { name: "A", ability: 7, course: 8, jockey: 6, popularityRank: 1 },
    { name: "B", ability: 6, course: 7, jockey: 6, popularityRank: 2 }
  ]);
  assert.ok(rows[0].breakdown["距離・コース適性"]);
  assert.equal(rows[0].breakdown["人気度"].weight, 0.05);
  assert.equal(rows[0].breakdown["距離・コース適性"].weight, 0.15);
});
