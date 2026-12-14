"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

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
