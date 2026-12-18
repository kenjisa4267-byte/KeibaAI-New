"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "keiba-ai-v2.js"), "utf8");
const context = { window: {} };
vm.runInNewContext(source, context);
const ai = context.window.KeibaAI;

test("model weights sum to one and match the documented factors", () => {
  const weights = ai.weights;
  assert.equal(Object.values(weights).reduce((a, b) => a + b, 0), 1);
  assert.deepEqual(Object.keys(weights).sort(), ["course", "distance", "jockey", "overall", "popularity", "venue"].sort());
});

test("record score is reliability-shrunk toward neutral for small samples", () => {
  const one = ai.parseRecord("1-0-0-0");
  const ten = ai.parseRecord("10-0-0-0");
  assert.ok(one && ten);
  assert.ok(ai.adjustedScore(one) < ai.adjustedScore(ten));
  assert.ok(ai.adjustedScore(one) < one.rawScore);
});

test("invalid or unavailable popularity does not create an extreme score", () => {
  assert.equal(ai.popularityScore(null, 12), null);
  assert.equal(ai.popularityScore(0, 12), null);
  assert.equal(ai.popularityScore(13, 12), null);
  assert.equal(ai.popularityScore(1, 12), 10);
  assert.equal(ai.popularityScore(12, 12), 1);
});

test("prediction is deterministic and preserves all entrants", () => {
  const horses = [
    { name: "馬A", ability: 7, course: 6, jockey: 5, popularityRank: 1 },
    { name: "馬B", ability: 6, course: 7, jockey: 6, popularityRank: 2 },
    { name: "馬C", ability: 5, course: 5, jockey: 7, popularityRank: null }
  ];
  const first = ai.predict(horses);
  const second = ai.predict(horses);
  assert.equal(first.length, horses.length);
  assert.deepEqual(first.map(x => x.name), second.map(x => x.name));
  assert.deepEqual(first.map(x => x.rank), [1, 2, 3]);
  assert.ok(first.every(x => Number.isFinite(x.score)));
});

test("missing popularity is marked unavailable and uses neutral score", () => {
  const results = ai.predict([
    { name: "馬A", ability: 6, course: 6, jockey: 6, popularityRank: null },
    { name: "馬B", ability: 6, course: 6, jockey: 6, popularityRank: null }
  ]);
  for (const horse of results) {
    assert.equal(horse.breakdown["人気度"].score, 5.5);
    assert.equal(horse.breakdown["人気度"].available, false);
  }
});
